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
    pub(crate) kind: Option<String>,
}

pub async fn catalog(
    State(state): State<AppState>,
    Extension(p): Extension<Principal>,
    Query(filter): Query<Filter>,
) -> Result<Json<Value>, Error> {
    let state = state.snapshot_for(&p).await?;
    let table_only = filter.kind.as_deref() == Some("table");
    let (policies, attributes) = if let Some(access) = state.access.as_ref().filter(|_| table_only)
    {
        (
            access.row_policies(&state.pool).await?,
            access.sql_context(&state.pool, &p).await?,
        )
    } else {
        (Default::default(), json!({}))
    };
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
        .map(|a| {
            let mut definition = a.document.clone();
            if definition["row_sql"].is_null()
                && let Some(policy) = policies.get(&a.asset_path)
            {
                definition["row_sql"] = json!(policy);
            }
            definition
        })
        .collect();
    Ok(Json(
        json!({"assets":assets,"revision":state.catalog.revision,"sql_attributes":attributes}),
    ))
}

pub fn summarize(document: &Value) -> Value {
    let mut summary = serde_json::Map::new();
    for key in [
        "asset_path",
        "type",
        "display_name",
        "description",
        "legacy_paths",
    ] {
        if let Some(value) = document.get(key) {
            summary.insert(key.into(), value.clone());
        }
    }
    if let Some(columns) = document["columns"].as_array() {
        let search = columns
            .iter()
            .flat_map(|column| {
                [column["name"].as_str(), column["description"].as_str()]
                    .into_iter()
                    .flatten()
            })
            .collect::<Vec<_>>()
            .join(" ");
        summary.insert("column_search".into(), json!(search));
    }
    Value::Object(summary)
}

pub async fn workspace(
    state: &AppState,
    p: &Principal,
    path: Option<&str>,
) -> Result<Value, Error> {
    let (catalog, resources) = if state.targets.is_some() {
        let catalog = super::store::load_for(&state.pool, p, &state.parsed_catalogs).await?;
        // Resolve visibility after reading metadata so a newly read definition
        // is never filtered using an authorization lookup from an older view.
        let resources = match &state.access {
            Some(access) => Some(access.readable_resources(&state.pool, p).await?),
            None => None,
        };
        (catalog, resources)
    } else {
        (state.catalog.clone(), None)
    };
    let visible = |asset: &str| {
        p.can_read(asset)
            && resources
                .as_ref()
                .is_none_or(|resources| resources.contains(asset))
    };
    if let Some(path) = path {
        let asset = catalog
            .assets
            .get(path)
            .filter(|_| visible(path))
            .ok_or_else(Error::missing)?;
        return Ok(asset.document.clone());
    }
    let assets: Vec<_> = catalog
        .assets
        .values()
        .filter(|asset| visible(&asset.asset_path))
        .map(|asset| summarize(&asset.document))
        .collect();
    Ok(json!({"assets": assets, "revision": catalog.revision}))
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
    Json(mut input): Json<Registration>,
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
    let prior:Option<String>=sqlx::query_scalar("SELECT source FROM asset_definitions WHERE asset_path=$1 AND origin='runtime' AND owner_issuer=$2 AND owner_subject=$3")
        .bind(&input.asset_path).bind(&p.iss).bind(&p.sub).fetch_optional(&state.pool).await?;
    let legacy = prior
        .as_ref()
        .and_then(|v| serde_yaml::from_str::<Value>(v).ok())
        .and_then(|v| v.get("legacy_paths").cloned());
    let mut document: Value = serde_yaml::from_str(&input.source)
        .map_err(|_| Error::invalid("Invalid asset definition"))?;
    if !document.is_object() {
        return Err(Error::invalid("Asset definition must be an object"));
    }
    if document.get("legacy_paths").is_some() && document.get("legacy_paths") != legacy.as_ref() {
        return Err(Error::invalid(
            "Historical asset paths are migration-managed",
        ));
    }
    if let Some(legacy) = legacy {
        document["legacy_paths"] = legacy;
        input.source = document.to_string();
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
    crate::access::invalidate(&mut tx).await?;
    tx.commit().await?;
    Ok(Json(
        json!({"asset_path":input.asset_path,"revision":catalog.revision}),
    ))
}
