use crate::auth::UserId;
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use uuid::Uuid;

pub const MAX_ROWS: i32 = 100_000;
pub const MAX_COLUMNS: i32 = 1_024;
pub const MAX_TABS: usize = 32;
pub const MAX_CELLS: usize = 100_000;
pub const MAX_EDITS: usize = 10_000;
pub const MAX_INPUT_BYTES: i64 = 16 * 1024 * 1024;
pub const MAX_CELL_CHARS: usize = 32_767;
pub const MAX_MEMBERS: i64 = 100;
pub const PAGE_SIZE: i64 = 50;
pub const SYNC_WINDOW: i64 = 512;

#[derive(Default, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Scope {
    #[default]
    All,
    Owned,
    Shared,
    Trash,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Index {
    #[serde(default)]
    pub scope: Scope,
    #[serde(default)]
    pub q: String,
    #[serde(default)]
    pub offset: i64,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: Uuid,
    pub title: String,
    pub owner_id: UserId,
    pub owner_name: String,
    pub role: String,
    pub updated_by: UserId,
    pub updated_at: i64,
    pub revision: i64,
    #[serde(skip)]
    pub structure_revision: i64,
    pub cell_count: i32,
    pub archived: bool,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Books {
    pub items: Vec<Summary>,
    pub has_more: bool,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct Member {
    pub id: UserId,
    pub name: String,
    pub role: String,
}

#[derive(Clone, Serialize, sqlx::FromRow)]
pub struct Tab {
    pub id: Uuid,
    pub name: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Read {
    pub since: Option<i64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Range {
    pub tab_id: Uuid,
    pub range: String,
}

#[derive(Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Movement {
    #[default]
    Move,
    Refresh,
    Leave,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Presence {
    pub client_id: Uuid,
    #[serde(default)]
    pub action: Movement,
    pub tab_id: Option<Uuid>,
    pub range: Option<String>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Selection {
    pub user_id: UserId,
    pub name: String,
    pub tab_id: Uuid,
    pub range: String,
}

#[derive(Serialize)]
pub struct Participants {
    pub revision: i64,
    pub participants: Vec<Selection>,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Style {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub bold: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub italic: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub underline: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub strike: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub align: Option<Align>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub format: Option<Format>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fill: Option<String>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Align {
    Left,
    Center,
    Right,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Number,
    Currency,
    Percent,
    Date,
    Integer,
    Decimal,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Cell {
    pub tab_id: Uuid,
    pub address: String,
    pub input: String,
    pub style: Json<Style>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workbook {
    #[serde(flatten)]
    pub summary: Summary,
    pub tabs: Vec<Tab>,
    pub members: Vec<Member>,
    pub cells: Vec<Cell>,
    pub full: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeResult {
    pub id: Uuid,
    pub tab_id: Uuid,
    pub range: String,
    pub revision: i64,
    pub cells: Vec<Cell>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Create {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub folder_id: Option<Uuid>,
    pub mutation_id: Uuid,
    pub title: String,
    pub tabs: Option<Vec<InitialTab>>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct InitialTab {
    pub name: String,
    #[serde(default)]
    pub cells: Vec<Edit>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Edit {
    pub address: String,
    pub input: Option<String>,
    pub style: Option<Style>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Changes {
    pub mutation_id: Uuid,
    pub expected_revision: i64,
    pub tab_id: Uuid,
    pub cells: Vec<Edit>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Structure {
    pub mutation_id: Uuid,
    pub expected_revision: i64,
    pub action: Action,
    pub name: Option<String>,
    pub tab_id: Option<Uuid>,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum Action {
    Rename,
    AddTab,
    RenameTab,
    DeleteTab,
    Archive,
    Restore,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Share {
    pub mutation_id: Uuid,
    pub expected_revision: i64,
    pub user_id: UserId,
    pub role: Role,
}

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Editor,
    Viewer,
    Remove,
}

#[derive(Serialize, Clone, Copy, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub id: Uuid,
    pub revision: i64,
    pub tab_id: Option<Uuid>,
}

pub struct Batch {
    pub tab_id: Uuid,
    pub rows: Vec<i32>,
    pub columns: Vec<i32>,
    pub values: Vec<Option<String>>,
    pub styles: Vec<Option<String>>,
}

#[derive(sqlx::FromRow)]
pub struct Locked {
    pub id: Uuid,
    pub owner_id: UserId,
    pub revision: i64,
    pub structure_revision: i64,
    pub archived: bool,
    pub live_cells: i32,
    pub input_bytes: i32,
}

#[derive(Default, sqlx::FromRow)]
pub struct Delta {
    pub conflict: bool,
    pub cells: i64,
    pub bytes: i64,
}
