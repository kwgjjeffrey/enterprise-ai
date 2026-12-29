use crate::auth::UserId;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use uuid::Uuid;

pub type Cells = Map<String, Value>;
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Item {
    pub id: String,
    pub values: Cells,
}

#[derive(Deserialize, Serialize, Clone)]
#[serde(deny_unknown_fields)]
pub struct List {
    pub version: u8,
    #[serde(default)]
    pub id: String,
    pub title: String,
    pub roles: Cells,
    pub fields: Vec<Value>,
    pub items: Vec<Item>,
}

pub fn blank(title: String) -> List {
    List {
        version: 1,
        id: String::new(),
        title,
        roles: serde_json::from_value(
            json!({"title":"title","status":"status","assignee":"assignee"}),
        )
        .unwrap(),
        fields: vec![
            json!({"id":"title","type":"text","name":"Task","required":true}),
            json!({"id":"status","type":"single_select","name":"Status","options":[
                {"id":"todo","name":"Not started","color":"#E2E8F0"},
                {"id":"doing","name":"In progress","color":"#DBEAFE"},
                {"id":"blocked","name":"Blocked","color":"#FEF3C7"},
                {"id":"done","name":"Done","color":"#DCFCE7"},
                {"id":"cancelled","name":"Cancelled","color":"#FEE2E2"}
            ]}),
            json!({"id":"assignee","name":"Assignee","type":"identity","accepts":["member","agent"]}),
            json!({"id":"note","type":"text","name":"Notes"}),
        ],
        items: vec![],
    }
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Create {
    pub mutation_id: Uuid,
    pub folder_id: Option<Uuid>,
    pub title: Option<String>,
    pub list: Option<List>,
}
#[derive(Deserialize, Serialize)]
#[serde(
    tag = "operation",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Command {
    AddTask {
        task_id: Option<String>,
        values: Cells,
    },
    UpdateTask {
        task_id: String,
        expected: Cells,
        changes: Cells,
    },
    RemoveTask {
        task_id: String,
        expected: Cells,
    },
    AddField {
        field: Value,
    },
    UpdateField {
        field_id: String,
        expected: Value,
        changes: Cells,
    },
    RenameList {
        title: String,
        expected: String,
    },
    Archive,
    Restore,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Change {
    pub mutation_id: Uuid,
    pub expected_revision: i64,
    pub command: Command,
}
#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Access {
    pub mutation_id: Uuid,
    pub expected_revision: i64,
    pub user_id: UserId,
    pub role: String,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Receipt {
    pub id: Uuid,
    pub revision: i64,
    pub task_id: Option<String>,
}
#[derive(sqlx::FromRow)]
pub struct File {
    pub id: Uuid,
    pub owner_id: UserId,
    pub title: String,
    pub fields: Value,
    pub roles: Value,
    pub revision: i64,
    pub schema_revision: i64,
    pub archived: bool,
    pub role: String,
}
#[derive(Deserialize, Default)]
#[serde(default, deny_unknown_fields)]
pub struct Search {
    pub q: String,
    pub offset: i64,
}
