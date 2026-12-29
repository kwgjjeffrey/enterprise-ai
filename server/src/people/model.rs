use crate::{auth::UserId, department::model::Configuration};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Person {
    pub id: UserId,
    pub email: String,
    pub display_name: String,
    pub avatar_url: Option<String>,
    pub department_id: Option<Uuid>,
    pub manager_id: Option<UserId>,
    pub title: String,
    pub location: String,
    pub employee_number: String,
    pub revision: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Directory {
    pub people: Vec<Person>,
    pub departments: Configuration,
    pub can_edit: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Detail {
    pub person: Person,
    pub department_path: Vec<Uuid>,
    pub manager_chain: Vec<UserId>,
    pub direct_reports: Vec<UserId>,
    pub all_reports: Vec<UserId>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Edit {
    // Use an explicit null to unassign membership; missing keys must not
    // silently clear fields when an older client retries an edit.
    #[serde(deserialize_with = "nullable")]
    pub department_id: Option<Uuid>,
    #[serde(deserialize_with = "nullable")]
    pub manager_id: Option<UserId>,
    pub title: String,
    pub location: String,
    pub employee_number: String,
    pub expected_revision: i64,
}

fn nullable<'de, T: Deserialize<'de>, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<T>, D::Error> {
    Option::deserialize(d)
}
