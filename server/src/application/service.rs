use super::{
    dao,
    model::{
        Application, ApplicationInput, ApplicationQuery, ApplicationSummary, CreatedApplication,
        StageInput,
    },
};
use crate::http::{ApiError, text};
use sqlx::PgPool;
use uuid::Uuid;

const MISSING: ApiError = ApiError::NotFound("Application not found.");

pub async fn list(
    pool: &PgPool,
    mut query: ApplicationQuery,
) -> Result<Vec<ApplicationSummary>, ApiError> {
    text(&mut query.q, "Search", 120, false)?;
    Ok(dao::list(pool, query).await?)
}

pub async fn get(pool: &PgPool, id: Uuid) -> Result<Application, ApiError> {
    dao::get(pool, id).await?.ok_or(MISSING)
}

pub async fn create(
    pool: &PgPool,
    input: ApplicationInput,
) -> Result<CreatedApplication, ApiError> {
    let mut tx = pool.begin().await?;
    let status = dao::job_status(&mut tx, input.job_id)
        .await?
        .ok_or(ApiError::NotFound("Job not found."))?;
    if status != "open" {
        return Err(ApiError::Conflict(
            "Open this job before adding applications.",
        ));
    }
    if !dao::talent_exists(&mut tx, input.talent_id).await? {
        return Err(ApiError::NotFound("Talent profile not found."));
    }
    let id = dao::create(&mut tx, input)
        .await?
        .ok_or(ApiError::Conflict(
            "This candidate already has an application for this job.",
        ))?;
    dao::record_stage(&mut tx, id, None, "applied").await?;
    tx.commit().await?;
    Ok(CreatedApplication { id })
}

pub async fn change_stage(
    pool: &PgPool,
    id: Uuid,
    input: StageInput,
) -> Result<Application, ApiError> {
    let mut tx = pool.begin().await?;
    let current = dao::lock_stage(&mut tx, id).await?.ok_or(MISSING)?;
    let next = input.stage.as_str();
    if current != next {
        if current != input.expected_stage.as_str() {
            return Err(ApiError::Conflict(
                "The application stage changed. Reload the application and try again.",
            ));
        }
        dao::update_stage(&mut tx, id, next).await?;
        dao::record_stage(&mut tx, id, Some(&current), next).await?;
    }
    tx.commit().await?;
    get(pool, id).await
}

pub async fn require_exists(
    pool: &sqlx::PgPool,
    id: uuid::Uuid,
) -> Result<(), crate::http::ApiError> {
    if !super::dao::exists(pool, id).await? {
        return Err(crate::http::ApiError::NotFound("Application not found."));
    }
    Ok(())
}

pub async fn require_locked(
    conn: &mut sqlx::PgConnection,
    id: Uuid,
) -> Result<(), crate::http::ApiError> {
    if !super::dao::lock(conn, id).await? {
        return Err(crate::http::ApiError::NotFound("Application not found."));
    }
    Ok(())
}
