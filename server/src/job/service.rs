use super::{
    dao,
    model::{Job, JobInput, JobQuery, JobSummary},
};
use crate::http::{ApiError, text};
use sqlx::PgPool;
use uuid::Uuid;

const MISSING: ApiError = ApiError::NotFound("Job not found.");

pub async fn list(pool: &PgPool, mut query: JobQuery) -> Result<Vec<JobSummary>, ApiError> {
    text(&mut query.q, "Search", 120, false)?;
    Ok(dao::list(pool, query).await?)
}

pub async fn get(pool: &PgPool, id: Uuid) -> Result<Job, ApiError> {
    dao::get(pool, id).await?.ok_or(MISSING)
}

pub async fn save(pool: &PgPool, id: Option<Uuid>, mut input: JobInput) -> Result<Job, ApiError> {
    text(&mut input.title, "Job title", 180, true)?;
    text(&mut input.department, "Department", 120, false)?;
    text(&mut input.location, "Location", 120, false)?;
    text(&mut input.employment_type, "Employment type", 80, false)?;
    text(&mut input.description, "Description", 12_000, false)?;
    text(&mut input.requirements, "Requirements", 12_000, false)?;
    match id {
        Some(id) => dao::update(pool, id, input).await?.ok_or(MISSING),
        None => Ok(dao::create(pool, input).await?),
    }
}
