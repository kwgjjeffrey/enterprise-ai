use super::{
    model::{Job, JobInput, JobQuery, JobSummary},
    service,
};
use crate::http::ApiError;
use axum::{
    Json, Router,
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
    Query(query): Query<JobQuery>,
) -> Result<Json<Vec<JobSummary>>, ApiError> {
    Ok(Json(service::list(&pool, query).await?))
}

async fn detail(State(pool): State<PgPool>, Path(id): Path<Uuid>) -> Result<Json<Job>, ApiError> {
    Ok(Json(service::get(&pool, id).await?))
}

async fn create(
    State(pool): State<PgPool>,
    Json(input): Json<JobInput>,
) -> Result<(StatusCode, Json<Job>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(service::save(&pool, None, input).await?),
    ))
}

async fn update(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<JobInput>,
) -> Result<Json<Job>, ApiError> {
    Ok(Json(service::save(&pool, Some(id), input).await?))
}
