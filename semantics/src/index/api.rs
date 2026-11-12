use crate::{AppState, auth::Principal, http::Error};
use axum::{
    Extension, Json,
    extract::{Query, State},
};
use serde_json::Value;
pub async fn search(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Query(q): Query<super::service::Search>,
) -> Result<Json<Value>, Error> {
    super::service::search(&s, &p, q).await.map(Json)
}
