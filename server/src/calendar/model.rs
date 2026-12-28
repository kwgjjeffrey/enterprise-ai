use crate::auth::UserId;
use serde::{Deserialize, Serialize};
use sqlx::types::Json;
use uuid::Uuid;

// A single calendar is an object. A comparison is a Calendar operation
// with its own contract, permission and result, never a view modifier.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FreeSlotsQuery {
    pub calendars: Vec<String>,
    pub minutes: u16,
    pub from: Option<String>,
    pub to: Option<String>,
    pub time_zone: Option<String>,
    pub start_time: Option<String>,
    pub end_time: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeSlots {
    pub from: String,
    pub to: String,
    pub time_zone: String,
    pub minutes: u16,
    pub windows: Vec<FreeWindow>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FreeWindow {
    pub start: String,
    pub end: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Range {
    pub from: String,
    pub to: String,
    pub time_zone: String,
    #[serde(default)]
    pub filter: String,
    #[serde(default)]
    pub q: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Input {
    pub title: String,
    pub start_date: String,
    pub end_date: String,
    #[serde(default)]
    pub start_time: String,
    #[serde(default)]
    pub end_time: String,
    pub time_zone: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub recurrence: String,
    #[serde(default)]
    pub repeat_until: String,
    #[serde(default)]
    pub guest_ids: Vec<UserId>,
    #[serde(default)]
    pub color: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub availability: String,
    pub expected_revision: Option<i64>,
    pub request_id: Option<Uuid>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Cancel {
    pub expected_revision: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Skip {
    pub expected_revision: i64,
    pub occurrence_date: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Reply {
    pub expected_revision: i64,
    pub expected_response: String,
    pub response: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Guest {
    pub id: UserId,
    pub name: String,
    pub response: String,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: Uuid,
    pub revision: i64,
    pub organizer_id: UserId,
    pub organizer_name: String,
    pub title: String,
    pub start_date: String,
    pub end_date: String,
    pub start_time: String,
    pub end_time: String,
    pub time_zone: String,
    pub all_day: bool,
    pub recurrence: String,
    pub repeat_until: String,
    pub excluded_dates: Vec<String>,
    pub color: String,
    pub availability: String,
    pub location: String,
    pub description: String,
    pub guests: Json<Vec<Guest>>,
}

impl Event {
    pub fn participants(&self) -> Vec<UserId> {
        std::iter::once(self.organizer_id)
            .chain(self.guests.iter().map(|guest| guest.id))
            .collect()
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EventList {
    pub items: Vec<Occurrence>,
    pub truncated: bool,
}

#[derive(Serialize, sqlx::FromRow)]
#[serde(rename_all = "camelCase")]
pub struct Occurrence {
    pub id: Uuid,
    pub revision: i64,
    pub organizer_id: UserId,
    pub title: String,
    pub location: String,
    pub start_date: String,
    pub end_date: String,
    pub starts_at: i64,
    pub ends_at: i64,
    pub all_day: bool,
    pub time_zone: String,
    pub color: String,
    pub recurrence: String,
    pub response: String,
    pub availability: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AvailabilityQuery {
    pub start_date: String,
    pub end_date: String,
    #[serde(default)]
    pub start_time: String,
    #[serde(default)]
    pub end_time: String,
    pub time_zone: String,
    #[serde(default)]
    pub all_day: bool,
    #[serde(default)]
    pub guest_ids: Vec<UserId>,
    pub exclude_event_id: Option<Uuid>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Availability {
    pub busy: Vec<UserId>,
    pub alternatives: Vec<Slot>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Slot {
    pub start_date: String,
    pub end_date: String,
    pub start_time: String,
    pub end_time: String,
}
