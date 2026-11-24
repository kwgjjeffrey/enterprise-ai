use serde::{Deserialize, Serialize};
use uuid::Uuid;
#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub interviewer: String,
    pub interviewer_id: Option<crate::auth::UserId>,
    pub scheduled_at: i64,
    #[serde(default)]
    pub location: String,
    #[serde(default = "default_status")]
    pub status: String,
    #[serde(default)]
    pub mode: String,
    pub ends_at: Option<i64>,
    #[serde(default)]
    pub time_zone: String,
    #[serde(default)]
    pub building: String,
    #[serde(default)]
    pub floor: String,
    #[serde(default)]
    pub meeting_room: String,
    #[serde(default)]
    pub minutes: String,
    #[serde(default)]
    pub save_to_job: bool,
}
fn default_status() -> String {
    "scheduled".into()
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub id: Uuid,
    pub application_id: Uuid,
    pub title: String,
    pub notes: String,
    pub created_at: i64,
    pub updated_at: i64,
    pub interviewer_id: crate::auth::UserId,
    pub arranged_by: Option<crate::auth::UserId>,
    pub interviewer: String,
    pub scheduled_at: i64,
    pub ends_at: Option<i64>,
    pub location: String,
    pub status: String,
    pub mode: String,
    pub time_zone: String,
    pub building: String,
    pub floor: String,
    pub meeting_room: String,
    pub minutes: String,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: Uuid,
    pub application_id: Uuid,
    pub talent_id: Uuid,
    pub candidate: String,
    pub job: String,
    pub assignee: String,
    #[serde(rename = "activityId")]
    pub feedback_id: Option<Uuid>,
    pub scheduled_at: i64,
    pub ends_at: Option<i64>,
    pub time_zone: String,
    pub mode: String,
}
