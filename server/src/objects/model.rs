use super::page::{invalid, selection, uuid};
use crate::{auth::UserId, calendar::CalendarWindow, http::ApiError, messages};
use std::ops::Range;
use uuid::Uuid;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    pub path: String,
    pub revision: Option<String>,
    pub cursor: Option<String>,
    pub format: Option<Format>,
    pub include: Option<reference_text::Include>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Text,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resolve {
    pub references: Vec<Reference>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reference {
    pub path: String,
    pub revision: Option<String>,
    pub include: Option<reference_text::Include>,
}

pub enum Target {
    Messages(messages::objects::Target),
    Person(UserId),
    Document(Uuid, Option<Range<usize>>),
    TaskList(Uuid, Option<String>),
    Workbook(Uuid),
    Worksheet(Uuid, Uuid),
    CellText(Uuid, Uuid, String, bool),
    Cells(Uuid, Uuid, String),
    Event(Uuid),
    Calendar(CalendarWindow),
    Candidate(Uuid),
    Applications(Uuid),
    Application(Uuid),
    Job(Uuid),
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
            ["people", "users", id] => Ok(Self::Person(id.parse().map_err(|_| invalid())?)),
            ["docs", "documents", target] => {
                let (id, selected) = match target.split_once('#') {
                    Some((id, fragment)) => (id, Some(selection(fragment, 1024 * 1024)?)),
                    None => (*target, None),
                };
                Ok(Self::Document(uuid(id)?, selected))
            }
            ["docs", "task-lists", list] => Ok(Self::TaskList(uuid(list)?, None)),
            ["docs", "task-lists", list, "items", key] if crate::task_lists::valid_id(key) => {
                Ok(Self::TaskList(uuid(list)?, Some(key.to_string())))
            }
            ["sheets", "workbooks", book] => Ok(Self::Workbook(uuid(book)?)),
            ["sheets", "workbooks", book, "tabs", tab] => {
                Ok(Self::Worksheet(uuid(book)?, uuid(tab)?))
            }
            [
                "sheets",
                "workbooks",
                book,
                "tabs",
                tab,
                "cells",
                cell,
                field @ ("input" | "display"),
            ] => {
                if !cell.bytes().all(|c| c.is_ascii_alphanumeric()) {
                    return Err(invalid());
                }
                Ok(Self::CellText(
                    uuid(book)?,
                    uuid(tab)?,
                    cell.to_ascii_uppercase(),
                    *field == "display",
                ))
            }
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
            ["calendar", rest @ ..] => CalendarWindow::parse(rest).map(Self::Calendar),
            ["ats", "candidates", id] => Ok(Self::Candidate(uuid(id)?)),
            ["ats", "candidates", id, "applications"] => Ok(Self::Applications(uuid(id)?)),
            ["ats", "applications", id] => Ok(Self::Application(uuid(id)?)),
            ["ats", "jobs", id] => Ok(Self::Job(uuid(id)?)),
            _ => Err(invalid()),
        }
    }

    // Each resolver inherits the grant of its source reader. The existing
    // availability reader is a read-only POST.
    pub fn resource(&self) -> (&'static str, String) {
        match self {
            Self::Person(id) => (
                "recruitment/api/people/profile",
                format!("/api/people/{id}"),
            ),
            Self::Messages(target) => (
                "recruitment/api/messages/history",
                format!("/api/messages/{}", target.room),
            ),
            Self::TaskList(id, _) => (
                "recruitment/api/task-lists/get",
                format!("/api/task-lists/{id}"),
            ),
            Self::Document(id, _) => ("recruitment/api/docs/get", format!("/api/docs/{id}")),
            Self::Workbook(id) | Self::Worksheet(id, _) | Self::CellText(id, _, _, _) => {
                ("recruitment/api/sheets/get", format!("/api/sheets/{id}"))
            }
            Self::Cells(id, _, _) => (
                "recruitment/api/sheets/range",
                format!("/api/sheets/{id}/range"),
            ),
            Self::Event(id) => (
                "recruitment/api/calendar/detail",
                format!("/api/calendar/events/{id}"),
            ),
            Self::Calendar(_) => (
                "recruitment/api/calendar/availability",
                "/api/calendar/availability".into(),
            ),
            Self::Candidate(id) => ("recruitment/api/talent/get", format!("/api/talent/{id}")),
            Self::Applications(_) => (
                "recruitment/api/applications/list",
                "/api/applications".into(),
            ),
            Self::Application(id) => (
                "recruitment/api/applications/get",
                format!("/api/applications/{id}"),
            ),
            Self::Job(id) => ("recruitment/api/jobs/get", format!("/api/jobs/{id}")),
        }
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Scope {
    #[default]
    All,
    Docs,
    Messages,
    Calendar,
    People,
    Ats,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields, default)]
#[derive(Default)]
pub struct Search {
    pub q: String,
    pub scope: Scope,
    pub offset: u32,
}
