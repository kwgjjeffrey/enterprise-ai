use crate::{auth::Principal, http::Error};
use axum::{
    Extension, Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
#[derive(Deserialize)]
pub struct ViewQuery {
    pub asset_path: String,
}
pub async fn view(
    State(state): State<crate::AppState>,
    Extension(p): Extension<Principal>,
    Query(q): Query<ViewQuery>,
) -> Result<Json<Value>, Error> {
    let (path, fragment) = q
        .asset_path
        .split_once('#')
        .map_or((q.asset_path.as_str(), None), |(a, b)| (a, Some(b)));
    if let Some(asset) = state.catalog.assets.get(path).filter(|_| p.can_read(path)) {
        if let Some(fragment) = fragment {
            let (field, name) = if asset.document["type"] == "page" {
                ("views", "view")
            } else {
                ("columns", "name")
            };
            let child = asset.document[field]
                .as_array()
                .and_then(|v| v.iter().find(|v| v[name] == fragment))
                .ok_or_else(Error::missing)?;
            return Ok(Json(
                json!({"asset_path":path,"semantic_ref":q.asset_path,"type":if field=="views"{"view"}else{"column"},"definition":child}),
            ));
        }
        return Ok(Json(asset.document.clone()));
    }
    let entries:Vec<Value>=state.catalog.assets.values().filter(|a|p.can_read(&a.asset_path)&&(q.asset_path.is_empty()||a.asset_path.starts_with(&(q.asset_path.clone()+"/")))).map(|a|json!({"asset_path":a.asset_path,"type":a.document["type"],"display_name":a.document["display_name"],"description":a.document["description"]})).collect();
    if entries.is_empty() {
        return Err(Error::missing());
    }
    Ok(Json(
        json!({"assets":entries,"revision":state.catalog.revision}),
    ))
}
