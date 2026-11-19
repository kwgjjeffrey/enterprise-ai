use serde::{Deserialize, Serialize};
use uuid::Uuid;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub arrangement_id: Option<Uuid>,
    #[serde(default)]
    pub interviewer: String,
    pub interviewer_id: Option<crate::auth::UserId>,
    pub occurred_at: i64,
    pub outcome: String,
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
    pub arrangement_id: Uuid,
    pub interviewer_id: crate::auth::UserId,
    pub interviewer: String,
    pub occurred_at: i64,
    pub outcome: String,
}
