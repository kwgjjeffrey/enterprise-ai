use serde::{Deserialize, Serialize};
use uuid::Uuid;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Input {
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub outcome: String,
    #[serde(default)]
    pub reasons: Vec<String>,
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
    pub reviewer_id: crate::auth::UserId,
    pub reviewer: String,
    pub outcome: String,
    pub reasons: Vec<String>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationTask {
    pub id: Uuid,
    pub application_id: Uuid,
    pub talent_id: Uuid,
    pub candidate: String,
    pub job: String,
    pub assignee: String,
    #[serde(rename = "activityId")]
    pub evaluation_id: Option<Uuid>,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Evaluator {
    pub id: crate::auth::UserId,
    pub display_name: String,
    pub email: String,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PendingEvaluation {
    pub assigned_by_id: crate::auth::UserId,
    pub id: Uuid,
    pub assignee_id: crate::auth::UserId,
    pub assignee: String,
    pub assigned_by: String,
    pub created_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationTaskChange {
    #[serde(default)]
    pub save_to_job: bool,
    pub expected_assignee_id: crate::auth::UserId,
    pub assignee_id: crate::auth::UserId,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationTaskWithdrawal {
    pub expected_assignee_id: crate::auth::UserId,
}
#[derive(sqlx::FromRow)]
pub struct ManagedEvaluation {
    pub assignee_id: crate::auth::UserId,
    pub assigned_by: crate::auth::UserId,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationBatch {
    pub application_id: Uuid,
    pub assignee_id: Option<crate::auth::UserId>,
    #[serde(default)]
    pub assignee_ids: Vec<crate::auth::UserId>,
    #[serde(default)]
    pub save_to_job: bool,
}
