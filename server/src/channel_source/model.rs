use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChannelSource {
    pub id: Uuid,
    pub name: String,
    pub parent_id: Option<Uuid>,
    pub full_path: Vec<Uuid>,
    #[serde(default)]
    pub system_key: Option<String>,
    #[serde(default)]
    pub label: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct Configuration {
    pub revision: i64,
    pub nodes: Vec<ChannelSource>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Save {
    pub id: Option<Uuid>,
    pub name: String,
    pub parent_id: Option<Uuid>,
    pub expected_revision: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Delete {
    pub expected_revision: i64,
}
