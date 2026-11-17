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
    crate::http::optional_text(&mut input.department, "Department", 120)?;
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
    let mut tx = pool.begin().await?;
    let config = crate::department::dao::lock(&mut tx, false).await?;
    let selected = match input.department_id {
        Some(selected) => selected,
        None => match input.department.as_deref() {
            Some(name) => {
                let matches: Vec<_> = config.nodes.iter().filter(|n| n.name == name).collect();
                if matches.len() != 1 {
                    return Err(ApiError::Invalid("Select an existing department by departmentId. A legacy name must match exactly one department.".into()));
                }
                Some(matches[0].id)
            }
            None => None,
        },
    };
    let node = selected
        .map(|id| {
            config.nodes.iter().find(|n| n.id == id).ok_or_else(|| {
                ApiError::Invalid(
                    "Department no longer exists. Reload and select a department.".into(),
                )
            })
        })
        .transpose()?;
    let department_ref = node.map(crate::department::dao::snapshot);
    // Derive display text and paths only from locked configuration; callers cannot
    // supply a path or use a stale name to overwrite a newly renamed department.
    input.department = node.map(|n| n.name.clone());
    let result = match id {
        Some(id) => dao::update(&mut tx, id, input, department_ref)
            .await?
            .ok_or(MISSING)?,
        None => dao::create(&mut tx, input, department_ref).await?,
    };
    tx.commit().await?;
    Ok(result)
}
