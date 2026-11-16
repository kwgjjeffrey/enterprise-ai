use crate::http::ApiError;
use axum::{Json, Router, extract::State, routing::get};
use serde_json::{Value, json};
use sqlx::PgPool;
pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/config/offices", get(read).put(save))
        .with_state(pool)
}
async fn read(State(pool): State<PgPool>) -> Result<Json<Value>, ApiError> {
    Ok(Json(super::dao::read(&pool).await?))
}
#[derive(serde::Deserialize)]
struct Update {
    offices: Vec<super::model::Office>,
    expected: Value,
}
async fn save(
    State(pool): State<PgPool>,
    Json(mut input): Json<Update>,
) -> Result<Json<Value>, ApiError> {
    super::service::validate_offices(&mut input.offices)?;
    let value = json!(input.offices);
    if !super::dao::save(&pool, value.clone(), input.expected).await? {
        return Err(ApiError::Invalid(
            "Office configuration changed. Reload before saving.".into(),
        ));
    }
    Ok(Json(value))
}
