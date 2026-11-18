use super::{
    dao,
    model::{
        Application, ApplicationInput, ApplicationListItem, ApplicationQuery, CreatedApplication,
        JobPipeline, StageInput, StatusInput,
    },
};
use crate::http::{ApiError, text};
use sqlx::PgPool;
use uuid::Uuid;

const MISSING: ApiError = ApiError::NotFound("Application not found.");

pub async fn list(
    pool: &PgPool,
    mut query: ApplicationQuery,
) -> Result<Vec<ApplicationListItem>, ApiError> {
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
    let config = crate::channel_source::dao::lock(&mut tx, false).await?;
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
    if let Some(source_id) = input.source_application_id
        && dao::source_talent(&mut tx, source_id).await? != Some(input.talent_id)
    {
        return Err(ApiError::Invalid(
            "Source application must belong to this Talent.".into(),
        ));
    }
    let default = if input.source_application_id.is_some() {
        "other_job"
    } else {
        "talent_pool"
    };
    let node = config
        .nodes
        .iter()
        .find(|n| match input.channel_source_id {
            Some(id) => n.id == id,
            None => n.system_key.as_deref() == Some(default),
        })
        .ok_or_else(|| ApiError::Invalid("Select an existing channel source.".into()))?;
    let source = crate::channel_source::dao::snapshot(node);
    let id = dao::create(&mut tx, input, source)
        .await?
        .ok_or(ApiError::Conflict(
            "This candidate already has an application for this job.",
        ))?;
    dao::record_stage(&mut tx, id, None, "screening").await?;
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
    if current.stage != next {
        if current.status != "active" {
            return Err(ApiError::Conflict(
                "Restore this application before changing its stage.",
            ));
        }
        if current.stage != input.expected_stage.as_str() {
            return Err(ApiError::Conflict(
                "The application stage changed. Reload the application and try again.",
            ));
        }
        dao::update_stage(&mut tx, id, next).await?;
        dao::record_stage(&mut tx, id, Some(&current.stage), next).await?;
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

pub async fn pipeline(
    pool: &PgPool,
    query: ApplicationQuery,
) -> Result<Vec<JobPipeline>, ApiError> {
    Ok(dao::pipeline(pool, query).await?)
}
pub async fn change_status(
    pool: &PgPool,
    id: Uuid,
    mut input: StatusInput,
) -> Result<Application, ApiError> {
    if input.archive_reasons.len() > 20 {
        return Err(ApiError::Invalid(
            "Choose at most 20 archive reasons.".into(),
        ));
    }
    let mut reasons = Vec::new();
    for mut reason in input.archive_reasons.drain(..) {
        text(&mut reason, "Archive reason", 120, true)?;
        if !reasons
            .iter()
            .any(|value: &String| value.eq_ignore_ascii_case(&reason))
        {
            reasons.push(reason);
        }
    }
    let next = input.status.as_str();
    if (next == "archived" && reasons.is_empty()) || (next == "active" && !reasons.is_empty()) {
        return Err(ApiError::Invalid(
            "Archived applications need a reason; active applications have no archive reasons."
                .into(),
        ));
    }
    let mut tx = pool.begin().await?;
    let current = dao::lock_stage(&mut tx, id).await?.ok_or(MISSING)?;
    if current.status != next || current.archive_reasons != reasons {
        if current.status != input.expected_status.as_str()
            || current.updated_at != input.expected_updated_at
        {
            return Err(ApiError::Conflict(
                "The application changed. Reload and try again.",
            ));
        }
        dao::update_status(&mut tx, id, &current, next, &reasons).await?;
    }
    tx.commit().await?;
    get(pool, id).await
}

pub async fn change_channel_source(
    pool: &PgPool,
    id: Uuid,
    input: super::model::ChannelSourceInput,
) -> Result<Application, ApiError> {
    let mut tx = pool.begin().await?;
    let config = crate::channel_source::dao::lock(&mut tx, false).await?;
    let node = config
        .nodes
        .iter()
        .find(|n| n.id == input.channel_source_id)
        .ok_or_else(|| ApiError::Invalid("Select an existing channel source.".into()))?;
    let next = crate::channel_source::dao::snapshot(node);
    let current = dao::lock_stage(&mut tx, id).await?.ok_or(MISSING)?;
    if current.channel_source.as_ref().map(|v| &v.0) != Some(&next) {
        if current.updated_at != input.expected_updated_at {
            return Err(ApiError::Conflict(
                "The application changed. Reload and try again.",
            ));
        }
        dao::update_channel_source(&mut tx, id, next).await?;
    }
    tx.commit().await?;
    get(pool, id).await
}

pub async fn activity_counts(
    pool: &PgPool,
    id: Uuid,
) -> Result<super::model::ActivityCounts, ApiError> {
    dao::activity_counts(pool, id).await?.ok_or(MISSING)
}
