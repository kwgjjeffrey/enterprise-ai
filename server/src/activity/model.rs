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
    },
    Test {
        status: TestStatus,
        score: Option<i16>,
    },
    InterviewArrangement {
        interviewer: String,
        scheduled_at: i64,
        location: String,
        status: ArrangementStatus,
    },
    Interview {
        interviewer: String,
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
