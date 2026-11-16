use crate::{AppState, auth::Principal, http::Error};
use axum::{
    Extension, Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize)]
pub struct Filter {
    #[serde(rename = "type")]
    kind: Option<String>,
}

pub async fn catalog(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    Query(filter): Query<Filter>,
) -> Result<Json<Value>, Error> {
    let state = state.snapshot_for(&p).await?;
    let assets: Vec<_> = state
        .catalog
        .assets
        .values()
        .filter(|a| {
            p.can_read(&a.asset_path)
                && filter
                    .kind
                    .as_ref()
                    .is_none_or(|k| a.document["type"] == *k)
        })
        .map(|a| a.document.clone())
        .collect();
    Ok(Json(
        json!({"assets":assets,"revision":state.catalog.revision}),
    ))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Registration {
    asset_path: String,
    source: String,
}

pub async fn register(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(input): Json<Registration>,
) -> Result<Json<Value>, Error> {
    let prefix = format!("users/{}/", p.sub);
    if !p.scope.split_whitespace().any(|s| s == "assets:register")
        || !super::valid_path(&input.asset_path)
        || !input.asset_path.starts_with(&prefix)
        || !p.can_invoke(&input.asset_path)
    {
        return Err(Error::missing());
    }
    if input.source.len() > 256 * 1024 {
        return Err(Error::invalid("Asset definition is too large."));
    }
    // Validate the complete definition before touching persisted content.
    super::Catalog::from_sources(vec![(input.asset_path.clone(), input.source.clone())])
        .map_err(|e| Error::invalid(e.to_string()))?;
    let mut tx = state.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(8439217)")
        .execute(&mut *tx)
        .await?;
    let changed = sqlx::query("INSERT INTO asset_definitions(asset_path,source,origin,owner_issuer,owner_subject) VALUES($1,$2,'runtime',$3,$4) ON CONFLICT(asset_path) DO UPDATE SET source=EXCLUDED.source,updated_at=now() WHERE asset_definitions.origin='runtime' AND asset_definitions.owner_issuer=EXCLUDED.owner_issuer AND asset_definitions.owner_subject=EXCLUDED.owner_subject")
        .bind(&input.asset_path).bind(&input.source).bind(&p.iss).bind(&p.sub).execute(&mut *tx).await?;
    if changed.rows_affected() != 1 {
        return Err(Error::missing());
    }
    let catalog = super::store::load_in(&mut tx).await?;
    let targets = state
        .targets
        .as_ref()
        .ok_or_else(|| Error::invalid("Execution targets are unavailable."))?;
    let bindings =
        crate::invocation::extract(&catalog, targets).map_err(|e| Error::invalid(e.to_string()))?;
    crate::index::project(&mut tx, &catalog)
        .await
        .map_err(|_| Error::invalid("Could not index the asset."))?;
    crate::invocation::project(&mut tx, &catalog, &bindings)
        .await
        .map_err(|_| Error::invalid("Could not register its invocation."))?;
    tx.commit().await?;
    Ok(Json(
        json!({"asset_path":input.asset_path,"revision":catalog.revision}),
    ))
}
