use super::Assets;
use crate::http::ApiError;
use axum::{Json, Router, extract::State, http::HeaderMap, routing::get};
use serde_json::Value;

pub fn routes(state: Assets) -> Router {
    Router::new()
        .route("/catalog", get(catalog))
        .with_state(state)
}
async fn catalog(State(state): State<Assets>, headers: HeaderMap) -> Result<Json<Value>, ApiError> {
    state.catalog(&headers).await.map(Json)
}
