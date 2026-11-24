use super::{model::Input, service};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;
pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/{id}/activities", get(list).post(create))
        .route("/{id}/activities/{activity_id}", put(update))
        .route("/{id}/activities/{activity_id}/minutes", put(save_minutes))
        .with_state(pool)
}
async fn list(
    State(pool): State<PgPool>,
    Path(app): Path<Uuid>,
) -> Result<Json<Vec<Value>>, ApiError> {
    Ok(Json(service::list(&pool, app).await?))
}
async fn create(
    State(pool): State<PgPool>,
    Path(app): Path<Uuid>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<Input>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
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
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        service::update(&pool, app, id, actor.map(|a| a.0), input).await?,
    ))
}
#[derive(serde::Deserialize)]
struct Minutes {
    minutes: String,
}
async fn save_minutes(
    State(pool): State<PgPool>,
    Path((app, id)): Path<(Uuid, Uuid)>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<Minutes>,
) -> Result<Json<Value>, ApiError> {
    crate::interview_arrangement::service::save_minutes(
        &pool,
        app,
        id,
        actor.map(|a| a.0),
        input.minutes,
    )
    .await?;
    Ok(Json(json!({"id":id})))
}
