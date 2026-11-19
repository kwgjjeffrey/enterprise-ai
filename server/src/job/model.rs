use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum JobStatus {
    Draft,
    Open,
    Closed,
}

impl JobStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Open => "open",
            Self::Closed => "closed",
        }
    }
}

#[derive(Deserialize)]
pub struct JobQuery {
    #[serde(skip)]
    pub actor_id: Option<crate::auth::UserId>,
    #[serde(default)]
    pub q: String,
    pub status: Option<JobStatus>,
    #[serde(rename = "departmentId")]
    pub department_id: Option<Uuid>,
}

// Preserve the difference between omitted (legacy client) and explicit null (clear).
fn department_selection<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<Option<Option<Uuid>>, D::Error> {
    Option::<Uuid>::deserialize(d).map(Some)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JobInput {
    #[serde(default)]
    pub owner_id: Option<crate::auth::UserId>,
    #[serde(default)]
    pub hiring_manager_id: Option<crate::auth::UserId>,
    #[serde(default)]
    pub collaborator_ids: Vec<crate::auth::UserId>,
    #[serde(default)]
    pub resume_evaluator_ids: Vec<crate::auth::UserId>,
    #[serde(default)]
    pub interviewer_ids: Vec<crate::auth::UserId>,
    pub title: String,
    #[serde(default)]
    pub department: Option<String>,
    #[serde(default, deserialize_with = "department_selection")]
    pub department_id: Option<Option<Uuid>>,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub employment_type: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub requirements: String,
    pub status: JobStatus,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct JobSummary {
    pub owner_id: Option<crate::auth::UserId>,
    pub hiring_manager_id: Option<crate::auth::UserId>,
    pub collaborator_ids: Vec<crate::auth::UserId>,
    pub resume_evaluator_ids: Vec<crate::auth::UserId>,
    pub interviewer_ids: Vec<crate::auth::UserId>,
    pub id: Uuid,
    pub title: String,
    pub department: String,
    pub department_id: Option<Uuid>,
    pub department_ref: Option<serde_json::Value>,
    pub location: String,
    pub employment_type: String,
    pub status: String,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    #[sqlx(flatten)]
    #[serde(flatten)]
    pub summary: JobSummary,
    pub description: String,
    pub requirements: String,
}
