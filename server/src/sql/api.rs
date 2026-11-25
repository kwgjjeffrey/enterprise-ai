use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::State,
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::post,
};
use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Query {
    #[serde(alias = "sql")]
    query: String,
}
pub fn routes(state: crate::assets::Assets) -> Router {
    Router::new().route("/query", post(query)).with_state(state)
}
async fn query(
    State(state): State<crate::assets::Assets>,
    headers: HeaderMap,
    actor: Option<Extension<crate::auth::UserId>>,
    assets: Option<Extension<crate::auth::AssetAccess>>,
    Json(input): Json<Query>,
) -> Result<Response, ApiError> {
    let (catalog, attributes) =
        crate::telemetry::step("ats.sql.catalog", state.sql_catalog(&headers)).await?;
    let result = super::service::query(
        &state.pool,
        &catalog,
        &attributes,
        &input.query,
        actor.map(|a| a.0),
        &assets
            .ok_or(ApiError::Unauthorized("Sign in to execute SQL."))?
            .0,
    )
    .await?;
    crate::telemetry::step("ats.sql.response.encode", async {
        Ok(Json(result).into_response())
    })
    .await
}
