//! HTTP boundary; invocation service resolves descriptions without performing business operations.
use super::{Resolve, SqlRequest, resolve_request, resolve_sql};
use crate::{AppState, auth::Principal, http::Error};
use axum::{Extension, Json, extract::State};
use serde_json::Value;
pub async fn resolve(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(r): Json<Resolve>,
) -> Result<Json<Value>, Error> {
    resolve_request(&s, &p, r).map(Json)
}
pub async fn sql(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(r): Json<SqlRequest>,
) -> Result<Json<Value>, Error> {
    resolve_sql(&s, &p, r).map(Json)
}
