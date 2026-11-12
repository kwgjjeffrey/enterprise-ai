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
    s.catalog.get(&r.asset_path, &p)?;
    if !p.can_invoke(&r.asset_path) {
        return Err(Error::missing());
    }
    let binding = super::dao::get(&s.pool, &r.asset_path, &s.catalog.revision).await?;
    resolve_request(&s, &p, r, &binding).map(Json)
}
pub async fn sql(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(r): Json<SqlRequest>,
) -> Result<Json<Value>, Error> {
    let allowed = s
        .catalog
        .assets
        .values()
        .filter(|a| a.document["type"] == "table" && p.can_invoke(&a.asset_path))
        .map(|a| a.asset_path.clone())
        .collect::<Vec<_>>();
    let bindings = super::dao::tables(&s.pool, &allowed, &s.catalog.revision).await?;
    resolve_sql(&s, &p, r, &bindings).map(Json)
}
