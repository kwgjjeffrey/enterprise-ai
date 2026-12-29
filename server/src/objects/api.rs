use super::{
    discovery,
    model::{Resolve, View},
    service,
};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
use serde_json::Value;

pub fn routes(assets: Assets) -> Router {
    Router::new()
        .route("/view", get(view))
        .route("/search", post(search).layer(DefaultBodyLimit::max(4096)))
        .route(
            "/resolve",
            post(resolve).layer(DefaultBodyLimit::max(16 * 1024)),
        )
        .with_state(assets)
}

async fn resolve(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(input): Json<Resolve>,
) -> Result<Json<Value>, ApiError> {
    service::resolve(assets, actor, access, headers, input)
        .await
        .map(Json)
}

async fn view(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Query(input): Query<View>,
) -> Result<Json<Value>, ApiError> {
    service::view(&assets, actor, &access, &headers, input)
        .await
        .map(Json)
}

async fn search(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(input): Json<super::model::Search>,
) -> Result<Json<Value>, ApiError> {
    discovery::search(&assets, actor, &access, &headers, input)
        .await
        .map(Json)
}
