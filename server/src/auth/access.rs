use crate::http::ApiError;
use sqlx::PgPool;
use uuid::Uuid;

pub async fn job(pool: &PgPool, actor: crate::auth::UserId, id: Uuid) -> Result<(), ApiError> {
    let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM jobs WHERE id=$1 AND ($2 IN (owner_id,hiring_manager_id) OR $2=ANY(collaborator_ids)))")
        .bind(id).bind(actor).fetch_one(pool).await?;
    if allowed {
        Ok(())
    } else {
        Err(ApiError::NotFound("Job not found."))
    }
}

pub async fn application(
    pool: &PgPool,
    actor: crate::auth::UserId,
    id: Uuid,
) -> Result<(), ApiError> {
    let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=$1 AND (
        $2 IN (j.owner_id,j.hiring_manager_id) OR $2=ANY(j.collaborator_ids)
        OR EXISTS(SELECT 1 FROM resume_evaluation_tasks t WHERE t.application_id=a.id AND t.assignee_id=$2 AND t.withdrawn_at IS NULL)
        OR EXISTS(SELECT 1 FROM interview_arrangements t WHERE t.application_id=a.id AND t.status<>'cancelled' AND t.interviewer_id=$2)))")
        .bind(id).bind(actor).fetch_one(pool).await?;
    if allowed {
        Ok(())
    } else {
        Err(ApiError::NotFound("Application not found."))
    }
}

pub async fn users(pool: &PgPool, ids: &[super::UserId]) -> Result<(), ApiError> {
    if ids.len() > 100 {
        return Err(ApiError::Invalid("Select at most 100 people.".into()));
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM auth_users WHERE id=ANY($1)")
        .bind(ids)
        .fetch_one(pool)
        .await?;
    let unique: std::collections::HashSet<_> = ids.iter().collect();
    if count as usize != unique.len() {
        return Err(ApiError::Invalid("Select registered user accounts.".into()));
    }
    Ok(())
}

/// Resolve an explicitly registered account; never guess between namesakes.
pub async fn person(
    pool: &PgPool,
    id: Option<super::UserId>,
    name: &str,
) -> Result<(super::UserId, String), ApiError> {
    let matches: Vec<(super::UserId, String)> = if let Some(id) = id {
        sqlx::query_as("SELECT id,display_name FROM auth_users WHERE id=$1")
            .bind(id)
            .fetch_all(pool)
            .await?
    } else {
        sqlx::query_as("SELECT id,display_name FROM auth_users WHERE display_name=$1 LIMIT 2")
            .bind(name)
            .fetch_all(pool)
            .await?
    };
    if matches.len() != 1 {
        return Err(ApiError::Invalid(
            "Select a registered interviewer account.".into(),
        ));
    }
    Ok(matches.into_iter().next().expect("one account"))
}
