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
    if !["draft", "extended", "accepted", "declined", "withdrawn"].contains(&input.status.as_str())
    {
        return Err(ApiError::Invalid("Invalid offer status.".into()));
    }
    text(&mut input.terms, "Offer terms", 12000, false)?;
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
        .ok_or(ApiError::NotFound("Offer not found."))?;
    tx.commit().await?;
    Ok(record)
}
