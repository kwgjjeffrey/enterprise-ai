use crate::auth::UserId;
use serde::Deserialize;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Create {
    pub kind: String,
    #[serde(default)]
    pub name: String,
    pub member_ids: Vec<UserId>,
    pub client_id: Uuid,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Update {
    pub name: String,
    pub member_ids: Vec<UserId>,
    pub expected_revision: i64,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Preferences {
    pub muted: bool,
    pub pinned: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Read {
    pub through: i64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Window {
    pub before: Option<i64>,
    pub around: Option<i64>,
    pub since_revision: Option<i64>,
    pub limit: Option<i64>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Search {
    pub q: String,
    pub room_id: Option<Uuid>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Upload {
    pub name: String,
    pub data: String,
}
#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Origin {
    pub agent: String,
    pub thread_id: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Send {
    #[serde(default)]
    pub references: Vec<crate::objects::inline::Span>,
    pub client_id: Uuid,
    #[serde(default)]
    pub body: String,
    pub reply_to: Option<Uuid>,
    pub identity: String,
    pub origin: Option<Origin>,
    pub attachment: Option<Upload>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    #[serde(default)]
    pub references: Vec<crate::objects::inline::Span>,
    pub expected_revision: i64,
    pub body: String,
    #[serde(default)]
    pub remove: bool,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reaction {
    pub reaction: String,
    pub active: bool,
}

#[derive(sqlx::FromRow)]
pub struct Room {
    pub owner_id: UserId,
    pub kind: String,
    pub name: String,
    pub last_seq: i64,
    pub revision: i64,
    pub members_revision: i64,
}

/// The session principal never changes. A projected member is meaningful only
/// in one private test room, after checking its locked membership list.
#[derive(Clone, Copy)]
pub struct Viewer {
    pub account: UserId,
    pub test_contact: Option<UserId>,
}

#[derive(sqlx::FromRow)]
pub struct ObjectMessage {
    pub object_refs: sqlx::types::Json<Vec<crate::objects::inline::Span>>,
    pub id: Uuid,
    pub seq: i64,
    pub revision: i64,
    pub sender_id: UserId,
    pub author: String,
    pub identity: String,
    pub agent: Option<String>,
    pub sent_at: i64,
    pub body: String,
    pub body_len: i32,
    pub file_name: Option<String>,
    pub file_size: Option<i32>,
}

#[derive(sqlx::FromRow)]
pub struct ObjectMember {
    pub user_id: UserId,
    pub display_name: String,
    pub in_directory: bool,
}
