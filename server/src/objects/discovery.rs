//! Browser only. Discovery returns short labels and stable addresses. It
//! neither invokes an agent nor supplies the contents for a later turn.
use super::{
    dao,
    model::{Scope, Search},
};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::http::{HeaderMap, header};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Clone, Copy)]
pub(super) enum Source {
    Document,
    TaskList,
    Task,
    Workbook,
    Chat,
    Message,
    Calendar,
    Event,
    Person,
    Candidate,
    Job,
    Application,
}
use Source::*;

impl Source {
    fn scope(self) -> Scope {
        match self {
            Document | Workbook | TaskList | Task => Scope::Docs,
            Chat | Message => Scope::Messages,
            Calendar | Event => Scope::Calendar,
            Person => Scope::People,
            Candidate | Job | Application => Scope::Ats,
        }
    }

    // Source grants apply to the list/search AND its detail reader. A detail
    // route instance is sufficient for path-template grants. Row ACLs are
    // evaluated with the actual subject inside the discovery SQL as well.
    fn reads(self) -> &'static [(&'static str, &'static str)] {
        match self {
            TaskList | Task => &[
                ("task-lists/list", "/api/task-lists"),
                ("task-lists/get", "/api/task-lists/id"),
            ],
            Document => &[("docs/list", "/api/docs"), ("docs/get", "/api/docs/id")],
            Workbook => &[
                ("sheets/list", "/api/sheets"),
                ("sheets/get", "/api/sheets/id"),
            ],
            Chat => &[
                ("messages/inbox", "/api/messages"),
                ("messages/history", "/api/messages/id"),
            ],
            Message => &[
                ("messages/inbox", "/api/messages"),
                ("messages/search", "/api/messages/search"),
                ("messages/history", "/api/messages/id"),
            ],
            Event => &[
                ("calendar/list", "/api/calendar/events"),
                ("calendar/detail", "/api/calendar/events/id"),
            ],
            Person | Calendar => &[
                ("people/list", "/api/people"),
                ("people/profile", "/api/people/id"),
            ],
            Candidate => &[
                ("talent/list", "/api/talent"),
                ("talent/get", "/api/talent/id"),
            ],
            Job => &[("jobs/list", "/api/jobs"), ("jobs/get", "/api/jobs/id")],
            Application => &[
                ("applications/list", "/api/applications"),
                ("applications/get", "/api/applications/id"),
            ],
        }
    }
}

pub async fn search(
    assets: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    input: Search,
) -> Result<Value, ApiError> {
    let q = input.q.trim();
    if input.offset > 20_000 || q.chars().count() > 120 || q.contains('\0') {
        return Err(ApiError::Invalid("Invalid object search.".into()));
    }
    let view = "/api/objects/view";
    let denied = ApiError::Forbidden("Reference search is not available.");
    if headers.contains_key(header::AUTHORIZATION)
        || headers.contains_key("x-message-test-contact")
        || !access.permits(&["recruitment/api/objects/view".into()])
    {
        return Err(denied);
    }
    let mut sources = [
        Document,
        TaskList,
        Task,
        Workbook,
        Chat,
        Message,
        Person,
        Calendar,
        Event,
        Candidate,
        Job,
        Application,
    ]
    .into_iter()
    .filter(|s| input.scope == Scope::All || s.scope() == input.scope)
    .filter(|s| {
        s.reads()
            .iter()
            .all(|(name, _)| access.permits(&[format!("recruitment/api/{name}")]))
    })
    .collect::<Vec<_>>();
    let mut paths = vec![view];
    for source in &sources {
        for &(_, path) in source.reads() {
            if !paths.contains(&path) {
                paths.push(path);
            }
        }
    }
    let decisions = assets.allowed_reads(headers, actor, access, &paths).await?;
    let granted: BTreeMap<_, _> = paths.into_iter().zip(decisions).collect();
    if granted.get(view) != Some(&true) {
        return Err(denied);
    }
    sources.retain(|s| {
        s.reads()
            .iter()
            .all(|(_, path)| granted.get(path) == Some(&true))
    });
    if sources.iter().any(|s| matches!(s, Calendar))
        && !super::service::can_view_calendar(assets, actor, access, headers).await?
    {
        sources.retain(|s| !matches!(s, Calendar));
    }
    let limit = if input.scope == Scope::All { 3 } else { 16 };
    let (items, more) = dao::search(&assets.pool, actor, &sources, q, input.offset, limit).await?;
    let next = more.then_some(input.offset + limit);
    Ok(json!({"items":items,"next":next}))
}
