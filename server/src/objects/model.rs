use super::page::{invalid, selection, uuid};
use crate::{http::ApiError, messages};
use std::ops::Range;
use uuid::Uuid;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    pub path: String,
    pub cursor: Option<String>,
}

pub enum Target {
    Messages(messages::objects::Target),
    Document(Uuid, Option<Range<usize>>),
    Workbook(Uuid),
    Cells(Uuid, Uuid, String),
    Event(Uuid),
    Candidate(Uuid),
}

impl Target {
    // Split literal paths only. Do not normalize traversal, resolve a URL,
    // decode a second layer of percent escapes, or invoke arbitrary assets.
    pub fn parse(path: &str) -> Result<Self, ApiError> {
        let path = path.strip_prefix("sem://").ok_or_else(invalid)?;
        if let Some(path) = path.strip_prefix("messages/") {
            return messages::objects::Target::parse(path).map(Self::Messages);
        }
        match path.split('/').collect::<Vec<_>>().as_slice() {
            ["docs", "documents", target] => {
                let (id, selected) = match target.split_once('#') {
                    Some((id, fragment)) => (id, Some(selection(fragment, 1024 * 1024)?)),
                    None => (*target, None),
                };
                Ok(Self::Document(uuid(id)?, selected))
            }
            ["sheets", "workbooks", book] => Ok(Self::Workbook(uuid(book)?)),
            ["sheets", "workbooks", book, "tabs", tab, "ranges", cells] => {
                if !cells
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                {
                    return Err(invalid());
                }
                Ok(Self::Cells(
                    uuid(book)?,
                    uuid(tab)?,
                    cells.replace('-', ":").to_ascii_uppercase(),
                ))
            }
            ["calendar", "events", id] => Ok(Self::Event(uuid(id)?)),
            ["ats", "candidates", id] => Ok(Self::Candidate(uuid(id)?)),
            _ => Err(invalid()),
        }
    }

    // Each resolver inherits the grant of the corresponding application GET.
    pub fn resource(&self) -> (&'static str, String) {
        match self {
            Self::Messages(target) => (
                "recruitment/api/messages/history",
                format!("/api/messages/{}", target.room),
            ),
            Self::Document(id, _) => ("recruitment/api/docs/get", format!("/api/docs/{id}")),
            Self::Workbook(id) => ("recruitment/api/sheets/get", format!("/api/sheets/{id}")),
            Self::Cells(id, _, _) => (
                "recruitment/api/sheets/range",
                format!("/api/sheets/{id}/range"),
            ),
            Self::Event(id) => (
                "recruitment/api/calendar/detail",
                format!("/api/calendar/events/{id}"),
            ),
            Self::Candidate(id) => ("recruitment/api/talent/get", format!("/api/talent/{id}")),
        }
    }
}
