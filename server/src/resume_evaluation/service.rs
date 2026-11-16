use super::{
    dao,
    model::{Input, Record},
};
use crate::http::{ApiError, text};
use sqlx::PgPool;
use uuid::Uuid;
pub fn validate(input: &mut Input) -> Result<(), ApiError> {
    text(&mut input.title, "Title", 180, true)?;
    text(&mut input.notes, "Notes", 12000, false)?;
    if !["yes", "no"].contains(&input.outcome.as_str()) {
        return Err(ApiError::Invalid("Decision must be Yes or No.".into()));
    }
    if input.reasons.len() > 30 {
        return Err(ApiError::Invalid("Choose at most 30 reasons.".into()));
    }
    for reason in &mut input.reasons {
        text(reason, "Reason", 120, true)?;
    }
    input.reasons.sort();
    input.reasons.dedup();
    Ok(())
}
pub async fn list(pool: &PgPool, app: Uuid) -> Result<Vec<Record>, ApiError> {
    crate::application::require_exists(pool, app).await?;
    Ok(dao::list(pool, app).await?)
}
pub async fn reviewer(pool: &PgPool, actor: Option<Uuid>) -> Result<(Uuid, String), ApiError> {
    let actor = actor.ok_or(ApiError::Invalid("Sign in to record an evaluation.".into()))?;
    let name = sqlx::query_scalar("SELECT display_name FROM auth_users WHERE id=$1")
        .bind(actor)
        .fetch_one(pool)
        .await?;
    Ok((actor, name))
}
pub async fn create(
    pool: &PgPool,
    app: Uuid,
    actor: Option<Uuid>,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    let (actor, name) = reviewer(pool, actor).await?;
    let mut tx = pool.begin().await?;
    crate::application::dao::require_locked(&mut tx, app).await?;
    let record = dao::insert(&mut tx, app, &input, actor, &name).await?;
    tx.commit().await?;
    Ok(record)
}
pub async fn update(
    pool: &PgPool,
    app: Uuid,
    id: Uuid,
    actor: Option<Uuid>,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    let (actor, _) = reviewer(pool, actor).await?;
    let mut tx = pool.begin().await?;
    let old = dao::lock(&mut tx, app, id)
        .await?
        .ok_or(ApiError::NotFound("Resume evaluation not found."))?;
    if old.reviewer_id != actor {
        return Err(ApiError::Conflict(
            "Only the original evaluator can edit this evaluation.",
        ));
    }
    let record = dao::update(&mut tx, app, id, &input).await?;
    tx.commit().await?;
    Ok(record)
}

const APP_MISSING: ApiError = ApiError::NotFound("Application not found.");
pub async fn assign_tasks(
    pool: &PgPool,
    actor: Uuid,
    mut input: super::model::EvaluationBatch,
) -> Result<Vec<Uuid>, ApiError> {
    crate::auth::access::application(pool, actor, input.application_id).await?;
    input.assignee_ids.extend(input.assignee_id);
    input.assignee_ids.sort();
    input.assignee_ids.dedup();
    if input.assignee_ids.is_empty() {
        return Err(ApiError::Invalid("Select at least one evaluator.".into()));
    }
    crate::auth::access::users(pool, &input.assignee_ids).await?;
    let mut tx = pool.begin().await?;
    if !dao::lock_application(&mut tx, input.application_id).await? {
        return Err(APP_MISSING);
    }
    let mut ids = Vec::new();
    for assignee in &input.assignee_ids {
        ids.push(dao::assign_task(&mut tx, actor, input.application_id, *assignee).await?);
    }
    if input.save_to_job {
        sqlx::query("UPDATE jobs SET resume_evaluator_ids=resume_evaluator_ids || ARRAY(SELECT x FROM unnest($2::uuid[]) x WHERE NOT x=ANY(resume_evaluator_ids)),updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)")
            .bind(input.application_id).bind(&input.assignee_ids).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(ids)
}
pub async fn complete_task(
    pool: &PgPool,
    actor: Uuid,
    id: Uuid,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    let (_, name) = reviewer(pool, Some(actor)).await?;
    let mut tx = pool.begin().await?;
    let app = dao::lock_task(&mut tx, actor, id)
        .await?
        .ok_or(ApiError::Conflict(
            "Task is no longer pending or belongs to another evaluator.",
        ))?;
    let record = dao::insert(&mut tx, app, &input, actor, &name).await?;
    dao::finish_task(&mut tx, id, record.id).await?;
    tx.commit().await?;
    Ok(record)
}

pub fn evaluation_reasons() -> anyhow::Result<Vec<String>> {
    let bytes = if let Ok(path) = std::env::var("ATS_EVALUATION_REASONS_FILE") {
        std::fs::read(path)?
    } else {
        include_bytes!("../../config/evaluation-reasons.json").to_vec()
    };
    let mut reasons: Vec<String> = serde_json::from_slice(&bytes)?;
    for reason in &mut reasons {
        *reason = reason.trim().to_owned();
        anyhow::ensure!(
            !reason.is_empty() && reason.chars().count() <= 120,
            "Invalid evaluation reason configuration"
        );
    }
    let mut seen = std::collections::HashSet::new();
    reasons.retain(|reason| seen.insert(reason.clone()));
    Ok(reasons)
}

pub async fn pending_evaluations(
    pool: &PgPool,
    app_id: Uuid,
) -> Result<Vec<super::model::PendingEvaluation>, ApiError> {
    if !dao::application_exists(pool, app_id).await? {
        return Err(APP_MISSING);
    }
    Ok(dao::pending_evaluations(pool, app_id).await?)
}

pub async fn manage_evaluation(
    pool: &PgPool,
    actor: Uuid,
    id: Uuid,
    expected_assignee: Uuid,
    new_assignee: Option<Uuid>,
    save_to_job: bool,
) -> Result<(), ApiError> {
    let mut tx = pool.begin().await?;
    let task = dao::lock_managed_evaluation(&mut tx, id)
        .await?
        .ok_or(ApiError::Conflict(
            "This evaluation has already been completed or withdrawn. Refresh the application.",
        ))?;
    if task.assigned_by != actor {
        return Err(ApiError::Conflict(
            "Only the person who arranged this evaluation can change or withdraw it.",
        ));
    }
    if task.assignee_id != expected_assignee {
        return Err(ApiError::Conflict(
            "The evaluator has changed. Refresh the application before editing this arrangement.",
        ));
    }
    if let Some(assignee) = new_assignee {
        if !dao::evaluators(pool)
            .await?
            .iter()
            .any(|user| user.id == assignee)
        {
            return Err(ApiError::Invalid("Evaluator not found.".into()));
        }
        if let Err(error) = dao::change_evaluator(&mut tx, id, assignee).await {
            if error
                .as_database_error()
                .is_some_and(|error| error.code().as_deref() == Some("23505"))
            {
                return Err(ApiError::Conflict(
                    "This person already has a pending evaluation for this application.",
                ));
            }
            return Err(error.into());
        }
    } else {
        dao::withdraw_evaluation(&mut tx, id).await?;
    }
    if save_to_job && let Some(assignee) = new_assignee {
        sqlx::query("UPDATE jobs SET resume_evaluator_ids=CASE WHEN $2=ANY(resume_evaluator_ids) THEN resume_evaluator_ids ELSE array_append(resume_evaluator_ids,$2) END,updated_at=now() WHERE id=(SELECT a.job_id FROM applications a JOIN resume_evaluation_tasks t ON t.application_id=a.id WHERE t.id=$1)")
            .bind(id).bind(assignee).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}
