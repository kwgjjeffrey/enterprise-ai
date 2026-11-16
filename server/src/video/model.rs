use serde::{Deserialize, Serialize};
use uuid::Uuid;

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Role {
    Interviewer,
    Candidate,
}
impl Role {
    pub fn index(self) -> usize {
        match self {
            Self::Interviewer => 0,
            Self::Candidate => 1,
        }
    }
}

#[derive(Deserialize, Serialize)]
pub struct Claims {
    pub room: Uuid,
    pub role: Role,
    pub purpose: String,
    pub exp: u64,
    pub aud: String,
}

#[derive(sqlx::FromRow)]
pub struct Room {
    pub id: Uuid,
    pub title: String,
    pub interviewer: String,
    pub scheduled_at: i64,
    pub ends_at: Option<i64>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IceServer {
    pub urls: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub username: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub credential: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    pub id: Uuid,
    pub title: String,
    pub interviewer: String,
    pub scheduled_at: i64,
    pub role: Role,
    pub signal_token: String,
    pub ice_servers: Vec<IceServer>,
    pub relay_available: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub invite: Option<String>,
}
