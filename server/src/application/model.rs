use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Stage {
    Screening,
    Assessment,
    Interview,
    Offer,
    Hired,
}

impl Stage {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Screening => "screening",
            Self::Assessment => "assessment",
            Self::Interview => "interview",
            Self::Offer => "offer",
            Self::Hired => "hired",
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationQuery {
    #[serde(skip)]
    pub actor_id: Option<crate::auth::UserId>,
    pub talent_id: Option<Uuid>,
    pub job_id: Option<Uuid>,
    pub stage: Option<Stage>,
    pub status: Option<ApplicationStatus>,
    #[serde(default)]
    pub q: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationInput {
    pub talent_id: Uuid,
    pub job_id: Uuid,
    pub channel_source_id: Option<Uuid>,
    pub source_application_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageInput {
    pub stage: Stage,
    pub expected_stage: Stage,
}

#[derive(Serialize)]
pub struct CreatedApplication {
    pub id: Uuid,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationSummary {
    pub id: Uuid,
    pub talent_id: Uuid,
    pub talent_name: String,
    pub job_id: Uuid,
    pub job_title: String,
    pub department: String,
    pub stage: String,
    pub status: String,
    pub archive_reasons: Vec<String>,
    pub channel_source: Option<Json<serde_json::Value>>,
    pub updated_at: i64,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StageChange {
    pub id: i64,
    pub from_stage: Option<String>,
    pub to_stage: String,
    pub changed_at: i64,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Application {
    #[sqlx(flatten)]
    #[serde(flatten)]
    pub summary: ApplicationSummary,
    pub stage_history: Json<Vec<StageChange>>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApplicationStatus {
    Active,
    Archived,
}
impl ApplicationStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Archived => "archived",
        }
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusInput {
    pub status: ApplicationStatus,
    pub expected_status: ApplicationStatus,
    pub expected_updated_at: i64,
    pub archive_reasons: Vec<String>,
}
#[derive(sqlx::FromRow)]
pub struct ApplicationListRow {
    #[sqlx(flatten)]
    pub summary: ApplicationSummary,
    pub candidate: Json<crate::talent::model::TalentListRow>,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationListItem {
    #[serde(flatten)]
    pub summary: ApplicationSummary,
    pub candidate: crate::talent::model::TalentSummary,
}
#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct JobPipeline {
    pub job_id: Uuid,
    pub job_title: String,
    pub department: String,
    pub job_status: String,
    pub active: i64,
    pub archived: i64,
    pub stages: Json<serde_json::Value>,
}
#[derive(sqlx::FromRow)]
pub struct LockedApplication {
    pub stage: String,
    pub status: String,
    pub archive_reasons: Vec<String>,
    pub channel_source: Option<Json<serde_json::Value>>,
    pub updated_at: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ChannelSourceInput {
    pub channel_source_id: Uuid,
    pub expected_updated_at: i64,
}

#[derive(Serialize, sqlx::FromRow)]
pub struct ActivityCounts {
    pub resume_evaluation: i64,
    pub test: i64,
    pub interview: i64,
    pub offer: i64,
}
#[derive(sqlx::FromRow)]
pub(crate) struct Reference {
    pub id: uuid::Uuid,
    pub talent_id: uuid::Uuid,
    pub job_id: uuid::Uuid,
    pub stage: String,
    pub status: String,
    pub updated_at: i64,
}
