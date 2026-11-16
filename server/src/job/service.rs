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
    let mut people = input.collaborator_ids.clone();
    people.extend(&input.resume_evaluator_ids);
    people.extend(&input.interviewer_ids);
    people.extend(input.owner_id);
    people.extend(input.hiring_manager_id);
    crate::auth::access::users(pool, &people).await?;
    input.collaborator_ids.sort();
    input.collaborator_ids.dedup();
    input.resume_evaluator_ids.sort();
    input.resume_evaluator_ids.dedup();
    input.interviewer_ids.sort();
    input.interviewer_ids.dedup();
    match id {
        Some(id) => dao::update(pool, id, input).await?.ok_or(MISSING),
        None => Ok(dao::create(pool, input).await?),
    }
}
