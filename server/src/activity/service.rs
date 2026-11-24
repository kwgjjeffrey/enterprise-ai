//! Transport compatibility for the existing frontend. No activity persistence or business rules.
use super::model::{Input, Kind, project};
use crate::{
    assessment, http::ApiError, interview_arrangement, interview_feedback, offer, resume_evaluation,
};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;
pub async fn list(pool: &PgPool, app: Uuid) -> Result<Vec<Value>, ApiError> {
    crate::application::require_exists(pool, app).await?;
    let (evaluations, assessments, arrangements, feedback, offers) = tokio::try_join!(
        resume_evaluation::dao::list(pool, app),
        assessment::dao::list(pool, app),
        interview_arrangement::dao::list(pool, app),
        interview_feedback::dao::list(pool, app),
        offer::dao::list(pool, app)
    )?;
    let mut rows = Vec::new();
    for r in evaluations {
        rows.push(project("resume_evaluation", r)?);
    }
    for r in assessments {
        rows.push(project("test", r)?);
    }
    for r in arrangements {
        rows.push(project("interview_arrangement", r)?);
    }
    for r in feedback {
        rows.push(project("interview", r)?);
    }
    for r in offers {
        rows.push(project("offer", r)?);
    }
    rows.sort_by(|a, b| {
        b["createdAt"]
            .as_i64()
            .cmp(&a["createdAt"].as_i64())
            .then(a["id"].as_str().cmp(&b["id"].as_str()))
    });
    Ok(rows)
}
pub async fn create(
    pool: &PgPool,
    app: Uuid,
    actor: Option<crate::auth::UserId>,
    input: Input,
) -> Result<Value, ApiError> {
    if matches!(input.kind, Kind::Test | Kind::Offer) {
        let mut conn = pool.acquire().await?;
        crate::auth::access::require_application_job_member(&mut conn, actor, app).await?;
    }
    match input.kind {
        Kind::ResumeEvaluation => project(
            "resume_evaluation",
            resume_evaluation::service::create(pool, app, actor, input.decode()?).await?,
        ),
        Kind::Test => project(
            "test",
            assessment::service::create(pool, app, actor, input.decode()?).await?,
        ),
        Kind::InterviewArrangement => project(
            "interview_arrangement",
            interview_arrangement::service::create(pool, app, actor, input.decode()?).await?,
        ),
        Kind::Interview => project(
            "interview",
            interview_feedback::service::create(pool, app, actor, input.decode()?).await?,
        ),
        Kind::Offer => project(
            "offer",
            offer::service::create(pool, app, actor, input.decode()?).await?,
        ),
    }
}
pub async fn update(
    pool: &PgPool,
    app: Uuid,
    id: Uuid,
    actor: Option<crate::auth::UserId>,
    input: Input,
) -> Result<Value, ApiError> {
    if matches!(input.kind, Kind::Test | Kind::Offer) {
        let mut conn = pool.acquire().await?;
        crate::auth::access::require_application_job_member(&mut conn, actor, app).await?;
    }
    match input.kind {
        Kind::ResumeEvaluation => project(
            "resume_evaluation",
            resume_evaluation::service::update(pool, app, id, actor, input.decode()?).await?,
        ),
        Kind::Test => project(
            "test",
            assessment::service::update(pool, app, id, actor, input.decode()?).await?,
        ),
        Kind::InterviewArrangement => project(
            "interview_arrangement",
            interview_arrangement::service::update(pool, app, id, actor, input.decode()?).await?,
        ),
        Kind::Interview => project(
            "interview",
            interview_feedback::service::update(pool, app, id, actor, input.decode()?).await?,
        ),
        Kind::Offer => project(
            "offer",
            offer::service::update(pool, app, id, actor, input.decode()?).await?,
        ),
    }
}
