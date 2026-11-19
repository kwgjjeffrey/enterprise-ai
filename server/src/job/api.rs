use super::{
    model::{Job, JobInput, JobQuery, JobSummary},
    service,
};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::get,
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(detail).put(update))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
    Query(mut query): Query<JobQuery>,
) -> Result<Json<Vec<JobSummary>>, ApiError> {
    query.actor_id = actor.map(|a| a.0);
    Ok(Json(service::list(&pool, query).await?))
}

async fn detail(State(pool): State<PgPool>, Path(id): Path<Uuid>) -> Result<Json<Job>, ApiError> {
    Ok(Json(service::get(&pool, id).await?))
}

async fn create(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(mut input): Json<JobInput>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    input.owner_id = input.owner_id.or(actor.map(|a| a.0));
    if actor.is_some() && input.owner_id.is_none() {
        return Err(ApiError::Invalid("Select a job owner.".into()));
    }
    Ok((
        StatusCode::CREATED,
        Json(service::save(&pool, None, input).await?),
    ))
}

async fn update(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<JobInput>,
) -> Result<Json<Job>, ApiError> {
    if actor.is_some() && input.owner_id.is_none() {
        return Err(ApiError::Invalid("Select a job owner.".into()));
    }
    Ok(Json(service::save(&pool, Some(id), input).await?))
}

pub fn application_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/applications/{id}/job-people", get(application_people))
        .with_state(pool)
}
async fn application_people(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, ApiError> {
    Ok(Json(
        super::dao::application_people(&pool, id)
            .await?
            .ok_or(ApiError::NotFound("Application not found."))?,
    ))
}
