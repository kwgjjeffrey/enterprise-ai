use super::{
    model::{Input, Record},
    service,
};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use sqlx::PgPool;
use uuid::Uuid;
pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/{id}/interview-arrangements", get(list).post(create))
        .route("/{id}/interview-arrangements/{record_id}", put(update))
        .with_state(pool)
}
async fn list(
    State(pool): State<PgPool>,
    Path(app): Path<Uuid>,
) -> Result<Json<Vec<Record>>, ApiError> {
    Ok(Json(service::list(&pool, app).await?))
}
async fn create(
    State(pool): State<PgPool>,
    Path(app): Path<Uuid>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<Input>,
) -> Result<(StatusCode, Json<Record>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(service::create(&pool, app, actor.map(|a| a.0), input).await?),
    ))
}
async fn update(
    State(pool): State<PgPool>,
    Path((app, id)): Path<(Uuid, Uuid)>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<Input>,
) -> Result<Json<Record>, ApiError> {
    Ok(Json(
        service::update(&pool, app, id, actor.map(|a| a.0), input).await?,
    ))
}
#[derive(serde::Deserialize)]
struct Minutes {
    minutes: String,
}
pub fn task_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/interview-tasks", get(tasks))
        .with_state(pool)
}
async fn tasks(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
) -> Result<Json<Vec<super::model::Task>>, ApiError> {
    Ok(Json(match actor {
        Some(Extension(id)) => super::dao::tasks(&pool, id).await?,
        None => vec![],
    }))
}
pub fn minutes_routes(pool: PgPool) -> Router {
    Router::new()
        .route(
            "/{id}/interview-arrangements/{record_id}/minutes",
            put(minutes),
        )
        .with_state(pool)
}
async fn minutes(
    State(pool): State<PgPool>,
    Path((app, id)): Path<(Uuid, Uuid)>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<Minutes>,
) -> Result<Json<serde_json::Value>, ApiError> {
    service::save_minutes(&pool, app, id, actor.map(|a| a.0), input.minutes).await?;
    Ok(Json(serde_json::json!({"id":id})))
}
