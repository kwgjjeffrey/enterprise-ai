//! HTTP boundary; invocation service resolves descriptions without performing business operations.
use super::{Resolve, SqlRequest, resolve_request, resolve_sql};
use crate::{AppState, auth::Principal, http::Error};
use axum::{Extension, Json, extract::State};
use serde_json::Value;
pub async fn resolve(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(mut r): Json<Resolve>,
) -> Result<Json<Value>, Error> {
    let s = s.snapshot_for(&p).await?;
    r.asset_path = s.catalog.get(&r.asset_path, &p)?.asset_path.clone();
    if !p.can_invoke(&r.asset_path) {
        return Err(Error::missing());
    }
    let definitions = super::extract(
        &s.catalog,
        s.targets
            .as_deref()
            .ok_or_else(|| Error::invalid("Execution targets unavailable."))?,
    )
    .map_err(|e| Error::invalid(e.to_string()))?;
    let binding = definitions.get(&r.asset_path).ok_or_else(Error::missing)?;
    resolve_request(&s, &p, r, binding).map(Json)
}
pub async fn sql(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(r): Json<SqlRequest>,
) -> Result<Json<Value>, Error> {
    let s = s.snapshot_for(&p).await?;
    let allowed = s
        .catalog
        .assets
        .values()
        .filter(|a| a.document["type"] == "table" && p.can_invoke(&a.asset_path))
        .map(|a| a.asset_path.clone())
        .collect::<Vec<_>>();
    let mut bindings = super::extract(
        &s.catalog,
        s.targets
            .as_deref()
            .ok_or_else(|| Error::invalid("Execution targets unavailable."))?,
    )
    .map_err(|e| Error::invalid(e.to_string()))?;
    bindings.retain(|path, _| allowed.contains(path));
    resolve_sql(&s, &p, r, &bindings).map(Json)
}
