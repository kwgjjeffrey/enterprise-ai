use super::{dao, model::*, service};
use crate::http::ApiError;
use axum::{
    Json, Router,
    extract::{Path, State},
    routing::{delete, get},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/config/channel-sources", get(read).put(save))
        .route("/config/channel-sources/{id}", delete(remove))
        .with_state(pool)
}
async fn read(State(pool): State<PgPool>) -> Result<Json<Configuration>, ApiError> {
    Ok(Json(dao::read(&pool).await?))
}
async fn save(
    State(pool): State<PgPool>,
    Json(input): Json<Save>,
) -> Result<Json<Value>, ApiError> {
    let (configuration, id) = service::save(&pool, input).await?;
    Ok(Json(json!({"configuration":configuration,"id":id})))
}
async fn remove(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<Delete>,
) -> Result<Json<Configuration>, ApiError> {
    Ok(Json(
        service::delete(&pool, id, input.expected_revision).await?,
    ))
}
