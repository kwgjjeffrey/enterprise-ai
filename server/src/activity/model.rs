use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Recommendation {
    StrongYes,
    Yes,
    Mixed,
    No,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TestStatus {
    Pending,
    Passed,
    Failed,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ArrangementStatus {
    Scheduled,
    Completed,
    Cancelled,
}

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum OfferStatus {
    Draft,
    Extended,
    Accepted,
    Declined,
    Withdrawn,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum ActivityDetails {
    ResumeEvaluation {
        #[serde(default)]
        reviewer: String,
        outcome: Recommendation,
        #[serde(default)]
        reasons: Vec<String>,
        #[serde(default)]
        reviewer_id: Option<Uuid>,
    },
    Test {
        status: TestStatus,
        score: Option<i16>,
    },
    InterviewArrangement {
        interviewer: String,
        #[serde(default)]
        interviewer_id: Option<Uuid>,
        scheduled_at: i64,
        location: String,
        status: ArrangementStatus,
        #[serde(default)]
        mode: String,
        #[serde(default)]
        ends_at: Option<i64>,
        #[serde(default)]
        time_zone: String,
        #[serde(default)]
        building: String,
        #[serde(default)]
        floor: String,
        #[serde(default)]
        meeting_room: String,
        #[serde(default)]
        minutes: String,
    },
    Interview {
        interviewer: String,
        #[serde(default)]
        interviewer_id: Option<Uuid>,
        occurred_at: i64,
        outcome: Recommendation,
    },
    Offer {
        status: OfferStatus,
        terms: String,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivityInput {
    #[serde(default)]
    pub save_to_job: bool,
    pub title: String,
    #[serde(default)]
    pub notes: String,
    pub arrangement_id: Option<Uuid>,
    #[serde(flatten)]
    pub details: ActivityDetails,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Activity {
    pub id: Uuid,
    pub application_id: Uuid,
    pub title: String,
    pub notes: String,
    pub arrangement_id: Option<Uuid>,
    pub created_at: i64,
    #[serde(flatten)]
    pub details: Json<ActivityDetails>,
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
    pub activity_id: Option<Uuid>,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Evaluator {
    pub id: Uuid,
    pub display_name: String,
    pub email: String,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct PendingEvaluation {
    pub assigned_by_id: Uuid,
    pub id: Uuid,
    pub assignee_id: Uuid,
    pub assignee: String,
    pub assigned_by: String,
    pub created_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationTaskChange {
    #[serde(default)]
    pub save_to_job: bool,
    pub expected_assignee_id: Uuid,
    pub assignee_id: Uuid,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationTaskWithdrawal {
    pub expected_assignee_id: Uuid,
}
#[derive(sqlx::FromRow)]
pub struct ManagedEvaluation {
    pub assignee_id: Uuid,
    pub assigned_by: Uuid,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct InterviewTask {
    pub id: Uuid,
    pub application_id: Uuid,
    pub talent_id: Uuid,
    pub candidate: String,
    pub job: String,
    pub assignee: String,
    pub activity_id: Option<Uuid>,
    pub scheduled_at: i64,
    pub ends_at: Option<i64>,
    pub time_zone: String,
    pub mode: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EvaluationBatch {
    pub application_id: Uuid,
    pub assignee_id: Option<Uuid>,
    #[serde(default)]
    pub assignee_ids: Vec<Uuid>,
    #[serde(default)]
    pub save_to_job: bool,
}
