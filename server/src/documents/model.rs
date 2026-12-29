use crate::auth::UserId;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct LibraryQuery {
    pub q: String,
    pub scope: String,
    pub offset: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Create {
    pub folder_id: Option<Uuid>,
    pub operation_id: Option<Uuid>,
    pub template: Option<String>,
    pub title: String,
    #[serde(default)]
    pub text: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct ReadQuery {
    /// None reads the semantic text instead of the binary editing stream.
    pub since: Option<i64>,
    pub generation: i64,
    #[serde(skip)]
    pub opening_preview: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Merge {
    pub operation_id: Uuid,
    pub update: String,
    pub generation: i64,
    pub since: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    pub expected_revision: i64,
    pub kind: String,
    pub title: Option<String>,
    pub text: Option<String>,
    pub find: Option<String>,
    pub version: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Share {
    pub expected_access_revision: i64,
    pub user_id: UserId,
    pub role: String,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct HistoryQuery {
    pub before: Option<i64>,
    pub revision: Option<i64>,
    pub snapshot: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Comment {
    pub operation_id: Uuid,
    pub body: String,
    #[serde(default)]
    pub references: Vec<crate::objects::inline::Span>,
    #[serde(default)]
    pub quote: String,
    pub generation: Option<i64>,
    pub position: Option<Value>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Resolve {
    pub resolved: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Presence {
    pub client_id: i64,
    pub generation: i64,
    pub position: Option<Value>,
    pub leave: Option<bool>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ListItem {
    pub id: Uuid,
    pub title: String,
    pub owner_id: UserId,
    pub owner_name: String,
    pub role: String,
    pub updated_at: i64,
    pub revision: i64,
    pub archived: bool,
    pub excerpt: String,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Header {
    pub id: Uuid,
    pub title: String,
    pub revision: i64,
    pub generation: i64,
    pub access_revision: i64,
    pub role: String,
    pub owner_id: UserId,
    pub archived: bool,
    pub updated_at: i64,
    pub updated_by: UserId,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub user_id: UserId,
    pub name: String,
    pub role: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    #[serde(flatten)]
    pub header: Header,
    pub members: Vec<Member>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preview: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub snapshot: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub updates: Option<Vec<String>>,
    pub comment_count: i64,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Version {
    pub revision: i64,
    pub kind: String,
    pub actor_id: UserId,
    pub name: String,
    pub title: String,
    pub changed_at: i64,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct CommentItem {
    #[sqlx(json)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub references: Vec<crate::objects::inline::Span>,
    pub id: Uuid,
    pub actor_id: UserId,
    pub name: String,
    pub body: String,
    pub quote: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub position: Option<Value>,
    pub revision: i64,
    pub resolved: bool,
    pub created_at: i64,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Participant {
    pub user_id: UserId,
    pub name: String,
    pub client_id: i64,
    pub position: Option<Value>,
}
