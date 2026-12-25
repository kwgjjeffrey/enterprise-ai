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
    let allowed: bool = sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM ats_application_readers WHERE application_id=$1 AND subject_id=$2)")
        .bind(id).bind(actor).fetch_one(pool).await?;
    if allowed {
        Ok(())
    } else {
        Err(ApiError::NotFound("Application not found."))
    }
}

pub async fn interview(
    pool: &PgPool,
    actor: crate::auth::UserId,
    app: Uuid,
    arrangement: Uuid,
) -> Result<(), ApiError> {
    let mut tx = pool.begin().await?;
    let record = crate::interview_arrangement::dao::lock(&mut tx, app, arrangement)
        .await?
        .ok_or(ApiError::NotFound("Interview not found."))?;
    crate::interview_arrangement::service::require_editor(&mut tx, Some(actor), &record).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn application_job_member(
    conn: &mut sqlx::PgConnection,
    actor: Option<crate::auth::UserId>,
    app: Uuid,
) -> Result<bool, ApiError> {
    let Some(actor) = actor else { return Ok(true) };
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM applications a JOIN jobs j ON j.id=a.job_id WHERE a.id=$1 AND ($2 IN (j.owner_id,j.hiring_manager_id) OR $2=ANY(j.collaborator_ids)))")
        .bind(app).bind(actor).fetch_one(conn).await?)
}

pub async fn require_application_job_member(
    conn: &mut sqlx::PgConnection,
    actor: Option<crate::auth::UserId>,
    app: Uuid,
) -> Result<(), ApiError> {
    if application_job_member(conn, actor, app).await? {
        return Ok(());
    }
    Err(ApiError::NotFound("Application not found."))
}

pub async fn users(pool: &PgPool, ids: &[super::UserId]) -> Result<(), ApiError> {
    if ids.len() > 100 {
        return Err(ApiError::Invalid("Select at most 100 people.".into()));
    }
    let count: i64 = sqlx::query_scalar("SELECT count(*) FROM workspace_users WHERE id=ANY($1)")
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
        sqlx::query_as("SELECT id,display_name FROM workspace_users WHERE id=$1")
            .bind(id)
            .fetch_all(pool)
            .await?
    } else {
        sqlx::query_as("SELECT id,display_name FROM workspace_users WHERE display_name=$1 LIMIT 2")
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
