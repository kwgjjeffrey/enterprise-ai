use serde::Serialize;
use serde_json::Value;
use std::collections::BTreeMap;
#[derive(Clone, Serialize)]
pub struct Asset {
    pub asset_path: String,
    pub document: Value,
    #[serde(skip)]
    pub source: String,
}
#[derive(Clone)]
pub struct Catalog {
    pub assets: BTreeMap<String, Asset>,
    pub revision: String,
}
