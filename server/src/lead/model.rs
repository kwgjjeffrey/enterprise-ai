use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LeadStatus {
    Open,
    Converted,
}

impl LeadStatus {
    pub fn converted(&self) -> bool {
        matches!(self, Self::Converted)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeadQuery {
    #[serde(default)]
    pub q: String,
    pub status: Option<LeadStatus>,
    pub talent_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeadInput {
    #[serde(default)]
    pub owner_id: Option<Uuid>,
    pub resume: Option<crate::talent::model::Resume>,
    pub name: String,
    #[serde(default)]
    pub email: String,
    pub phone_e164: Option<String>,
    #[serde(default)]
    pub headline: String,
    #[serde(default)]
    pub company: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub source: String,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct LeadSummary {
    pub owner_id: Option<Uuid>,
    pub email: String,
    pub phone_e164: Option<String>,
    pub resume: Json<crate::talent::model::Resume>,
    pub id: Uuid,
    pub name: String,
    pub headline: String,
    pub company: String,
    pub location: String,
    pub source: String,
    pub converted_talent_id: Option<Uuid>,
    pub converted_at: Option<i64>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Lead {
    #[serde(flatten)]
    #[sqlx(flatten)]
    pub summary: LeadSummary,
    pub notes: Json<Vec<LeadNote>>,
}

#[derive(Serialize, Deserialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct LeadNote {
    pub id: Uuid,
    pub author: String,
    pub body: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Deserialize)]
pub struct NoteInput {
    #[serde(default)]
    pub author: String,
    pub body: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ConversionInput {
    pub phone_e164: Option<String>,
    pub availability: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversion {
    pub talent_id: Uuid,
}

#[derive(sqlx::FromRow)]
pub struct LockedLead {
    pub resume: Json<crate::talent::model::Resume>,
    pub name: String,
    pub email: String,
    pub phone_e164: Option<String>,
    pub headline: String,
    pub company: String,
    pub location: String,
    pub converted_talent_id: Option<Uuid>,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct TalentNote {
    pub id: Uuid,
    pub author: String,
    pub body: String,
    pub created_at: i64,
    pub source_lead_id: Option<Uuid>,
    pub source_created_at: Option<i64>,
}

#[derive(Deserialize)]
#[serde(tag = "field", content = "value", rename_all = "camelCase")]
pub enum LeadCellInput {
    OwnerId(Option<Uuid>),
    Name(String),
    Email(String),
    PhoneE164(String),
    Headline(String),
    Company(String),
    Location(String),
    Source(String),
    Resume(crate::talent::model::Resume),
}
