use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use uuid::Uuid;

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resume {
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
    pub summary: String,
    pub skills: Vec<String>,
    pub experience: Vec<Experience>,
    pub education: Vec<Education>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Experience {
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
    pub role: String,
    pub company: String,
    pub start: String,
    pub end: Option<String>,
    pub description: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Education {
    #[serde(flatten)]
    pub extra: serde_json::Map<String, serde_json::Value>,
    pub school: String,
    pub degree: String,
    pub field: String,
    pub graduation_year: i32,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TalentListFields {
    pub id: Uuid,
    pub name: String,
    pub headline: String,
    pub company: String,
    pub location: String,
    pub experience_years: i16,
    pub availability: String,
    pub tags: Vec<String>,
}

#[derive(Debug, Deserialize)]
pub struct TalentListRow {
    #[serde(flatten)]
    pub fields: TalentListFields,
    pub resume: TalentListResume,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct TalentListResume {
    pub skills: Vec<String>,
    pub experience: Vec<TalentListJob>,
    pub education: Vec<EducationSummary>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct TalentListJob {
    pub company: String,
    pub role: String,
    pub start: String,
    pub end: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TalentSummary {
    #[serde(flatten)]
    pub fields: TalentListFields,
    pub skills: Vec<String>,
    pub recent_work: Vec<WorkSummary>,
    pub education: Vec<EducationSummary>,
}

#[derive(Debug, Serialize)]
pub struct WorkSummary {
    pub company: String,
    pub role: String,
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(default)]
pub struct EducationSummary {
    pub school: String,
    pub field: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TalentDetail {
    pub id: Uuid,
    pub name: String,
    pub headline: String,
    pub company: String,
    pub location: String,
    pub experience_years: i16,
    pub availability: String,
    pub tags: Vec<String>,
    pub phone_e164: String,
    pub email: Option<String>,
    pub resume: Json<Resume>,
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ListQuery {
    pub q: Option<String>,
    pub location: Option<String>,
    pub availability: Option<String>,
    pub min_experience: Option<i16>,
    pub page: Option<i64>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TalentPage {
    pub items: Vec<TalentSummary>,
    pub total: i64,
    pub page: i64,
    pub page_size: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TalentFacets {
    pub locations: Vec<String>,
    pub total: i64,
    pub open: i64,
    pub in_conversation: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TalentInput {
    pub job_id: Option<Uuid>,
    pub name: String,
    pub phone_e164: String,
    pub email: Option<String>,
    #[serde(default)]
    pub headline: String,
    #[serde(default)]
    pub company: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub experience_years: i16,
    pub availability: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub resume: Resume,
}
