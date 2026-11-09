use super::{
    model::{Activity, ActivityInput},
    service,
};
use crate::http::ApiError;
use axum::{
    Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/{id}/activities", get(list).post(create))
        .route("/{id}/activities/{activity_id}", put(update))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    Path(app_id): Path<Uuid>,
) -> Result<Json<Vec<Activity>>, ApiError> {
    Ok(Json(service::list(&pool, app_id).await?))
}

async fn create(
    State(pool): State<PgPool>,
    Path(app_id): Path<Uuid>,
    Json(input): Json<ActivityInput>,
) -> Result<(StatusCode, Json<Activity>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(service::create(&pool, app_id, input).await?),
    ))
}

async fn update(
    State(pool): State<PgPool>,
    Path((app_id, id)): Path<(Uuid, Uuid)>,
    Json(input): Json<ActivityInput>,
) -> Result<Json<Activity>, ApiError> {
    Ok(Json(service::update(&pool, app_id, id, input).await?))
}
