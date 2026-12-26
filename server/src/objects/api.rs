use super::{model::View, service};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::{
    Extension, Json, Router,
    extract::{Query, State},
    http::HeaderMap,
    routing::get,
};
use serde_json::Value;

pub fn routes(assets: Assets) -> Router {
    Router::new().route("/view", get(view)).with_state(assets)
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
