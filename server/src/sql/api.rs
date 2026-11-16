use crate::http::ApiError;
use axum::{Extension, Json, Router, extract::State, routing::post};
use serde::Deserialize;
use serde_json::Value;
use sqlx::PgPool;
#[derive(Deserialize)]
struct Query {
    query: String,
}
pub fn routes(pool: PgPool) -> Router {
    Router::new().route("/query", post(query)).with_state(pool)
}
async fn query(
    State(pool): State<PgPool>,
    actor: Option<Extension<uuid::Uuid>>,
    Json(input): Json<Query>,
) -> Result<Json<Value>, ApiError> {
    Ok(Json(
        super::service::query(&pool, &input.query, actor.map(|a| a.0)).await?,
    ))
}
