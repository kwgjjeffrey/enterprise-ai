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
    if !["pending", "passed", "failed"].contains(&input.status.as_str()) {
        return Err(ApiError::Invalid("Invalid assessment status.".into()));
    }
    if input.score.is_some_and(|s| !(0..=100).contains(&s)) {
        return Err(ApiError::Invalid("Score must be between 0 and 100.".into()));
    }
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
    let mut tx = pool.begin().await?;
    crate::application::require_locked(&mut tx, app).await?;
    let record = dao::insert(&mut tx, app, &input).await?;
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
    let mut tx = pool.begin().await?;
    let record = dao::update(&mut tx, app, id, &input)
        .await?
        .ok_or(ApiError::NotFound("Assessment not found."))?;
    tx.commit().await?;
    Ok(record)
}
