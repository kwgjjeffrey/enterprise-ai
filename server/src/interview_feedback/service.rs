use super::{
    dao,
    model::{Input, Record},
};
use crate::{
    http::{ApiError, text},
    interview_arrangement,
};
use sqlx::PgPool;
use uuid::Uuid;
pub fn validate(input: &mut Input) -> Result<(), ApiError> {
    text(&mut input.title, "Title", 180, true)?;
    text(&mut input.notes, "Notes", 12000, false)?;
    if !["strong_yes", "yes", "mixed", "no"].contains(&input.outcome.as_str()) {
        return Err(ApiError::Invalid(
            "Invalid interview recommendation.".into(),
        ));
    }
    interview_arrangement::service::timestamp(input.occurred_at)
}
async fn identify(pool: &PgPool, input: &mut Input) -> Result<(), ApiError> {
    let (id, name) =
        crate::auth::access::person(pool, input.interviewer_id, &input.interviewer).await?;
    input.interviewer_id = Some(id);
    input.interviewer = name;
    Ok(())
}
pub async fn list(pool: &PgPool, app: Uuid) -> Result<Vec<Record>, ApiError> {
    crate::application::require_exists(pool, app).await?;
    Ok(dao::list(pool, app).await?)
}
pub async fn create(
    pool: &PgPool,
    app: Uuid,
    _actor: Option<crate::auth::UserId>,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    identify(pool, &mut input).await?;
    let mut tx = pool.begin().await?;
    crate::application::require_locked(&mut tx, app).await?;
    let arrangement = if let Some(id) = input.arrangement_id {
        let scheduled = interview_arrangement::dao::lock(&mut tx, app, id)
            .await?
            .ok_or(ApiError::NotFound(
                "Interview arrangement not found for this application.",
            ))?;
        if scheduled.status != "scheduled" {
            return Err(ApiError::Conflict(
                "Feedback can only be recorded for a scheduled interview.",
            ));
        }
        interview_arrangement::dao::complete(&mut tx, app, id).await?;
        id
    } else {
        interview_arrangement::service::completed_for_feedback(
            &mut tx,
            app,
            &input.title,
            input.interviewer_id.expect("identified"),
            &input.interviewer,
            input.occurred_at,
        )
        .await?
    };
    let record = dao::insert(&mut tx, app, arrangement, &input).await?;
    tx.commit().await?;
    Ok(record)
}
pub async fn update(
    pool: &PgPool,
    app: Uuid,
    id: Uuid,
    _actor: Option<crate::auth::UserId>,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    identify(pool, &mut input).await?;
    let mut tx = pool.begin().await?;
    let old = dao::lock(&mut tx, app, id)
        .await?
        .ok_or(ApiError::NotFound("Interview feedback not found."))?;
    if input
        .arrangement_id
        .is_some_and(|id| id != old.arrangement_id)
    {
        return Err(ApiError::Invalid(
            "The interview link cannot be changed.".into(),
        ));
    }
    let record = dao::update(&mut tx, app, id, &input).await?;
    tx.commit().await?;
    Ok(record)
}
