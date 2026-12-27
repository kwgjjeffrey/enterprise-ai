use super::{
    model::{Reference, Resolve, Target, View},
    page::{Read, invalid},
    recruiting,
};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    calendar, documents,
    http::ApiError,
    people, sheets,
};
use axum::http::{HeaderMap, header};
use serde_json::{Value, json};
use std::{collections::HashMap, sync::Arc};
use tokio::{sync::Semaphore, task::JoinSet};

const MAX_REFERENCES: usize = 16;
const MAX_BATCH_BYTES: usize = 256 * 1024;
const DENIED: ApiError = ApiError::Forbidden("This object is not available to your account.");

// Browser only. The function catalog deliberately exposes only GET /view.
// A batch never accepts a principal, a capability or a command from its caller.
pub async fn resolve(
    assets: Assets,
    actor: UserId,
    access: AssetAccess,
    headers: HeaderMap,
    input: Resolve,
) -> Result<Value, ApiError> {
    static READS: Semaphore = Semaphore::const_new(4);
    let count = input.references.len();
    if !(1..=MAX_REFERENCES).contains(&count) {
        return Err(ApiError::Invalid(
            "Choose between one and sixteen references.".into(),
        ));
    }
    if headers.contains_key(header::AUTHORIZATION)
        || headers.contains_key("x-message-test-contact")
        || !assets
            .check_access(&headers, "GET", "/api/objects/view", Some((actor, &access)))
            .await?
    {
        return Err(DENIED);
    }
    let mut unique = HashMap::<Reference, Vec<usize>>::new();
    for (i, reference) in input.references.into_iter().enumerate() {
        unique.entry(reference).or_default().push(i);
    }
    // An opt-in representation of the same authorized page. Do not load
    // extra fields or cross object boundaries to produce the text.
    let readable = headers.get("x-reference-text").is_some_and(|v| v == "1");
    let shared = Arc::new((assets, access, headers));
    let mut jobs = JoinSet::new();
    for (reference, indices) in unique {
        let shared = shared.clone();
        jobs.spawn(async move {
            let (assets, access, headers) = shared.as_ref();
            let _guard = READS
                .acquire()
                .await
                .map_err(|_| ApiError::Unavailable("Object reads are unavailable."))?;
            let item = view(
                assets,
                actor,
                access,
                headers,
                View {
                    path: reference.path,
                    revision: reference.revision,
                    cursor: None,
                },
            )
            .await?;
            Ok::<_, ApiError>((indices, item))
        });
    }
    let mut objects = vec![Value::Null; count];
    let mut size = br#"{"objects":[]}"#.len() + count - 1;
    while let Some(result) = jobs.join_next().await {
        let (indices, object) =
            result.map_err(|_| ApiError::Unavailable("Unable to read the selected objects."))??;
        size += object.to_string().len() * indices.len();
        if size > MAX_BATCH_BYTES {
            return Err(ApiError::Invalid(
                "The previews are too large. Select fewer references or a smaller range.".into(),
            ));
        }
        for i in indices {
            objects[i] = object.clone();
        }
    }
    if readable {
        let readings: Vec<_> = objects.iter().map(reference_text::render).collect();
        if readings.iter().any(|s| s.len() > 32 * 1024)
            || readings.iter().map(String::len).sum::<usize>() > MAX_BATCH_BYTES
        {
            return Err(ApiError::Invalid(
                "Choose fewer references or a smaller selection.".into(),
            ));
        }
        return Ok(json!({"objects":objects,"readings":readings}));
    }
    Ok(json!({"objects":objects}))
}

pub async fn view(
    assets: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    input: View,
) -> Result<Value, ApiError> {
    let read = Read {
        actor,
        path: &input.path,
        expected: input.revision.as_deref(),
        cursor: input.cursor.as_deref(),
    };
    if read.path.len() > 256
        || read.cursor.is_some_and(|c| c.is_empty() || c.len() > 128)
        || read.expected.is_some_and(|r| {
            r.is_empty()
                || r.len() > 128
                || !r
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        })
    {
        return Err(invalid());
    }
    let target = Target::parse(&input.path)?;
    let (asset, uri) = target.resource();
    // Middleware applies the view grant on a GET. The batch route checks it
    // above. Every target also needs the source GET grant and row access.
    if headers.contains_key("x-message-test-contact")
        || !access.permits(&["recruitment/api/objects/view".into(), asset.into()])
        || !assets
            .check_access(headers, "GET", &uri, Some((actor, access)))
            .await?
    {
        return Err(DENIED);
    }
    let pool = &assets.pool;
    let mut result = match target {
        Target::Messages(target) => target.read(pool, read).await?,
        Target::Person(id) => {
            read.single()?;
            let person = people::reference(pool, id)
                .await?
                .ok_or(ApiError::NotFound("Person not found."))?;
            json!({"type":"person","id":id,"revision":person["revision"],"displayName":person["displayName"],
                "title":person["title"],"department":person["department"],"departmentId":person["departmentId"],
                "links":{},"next":null})
        }
        Target::Document(id, selected) => documents::object(pool, read, id, selected).await?,
        Target::Workbook(id) => sheets::object(pool, read, id, sheets::Selection::Book).await?,
        Target::Worksheet(id, tab) => {
            sheets::object(pool, read, id, sheets::Selection::Tab(tab)).await?
        }
        Target::CellText(id, tab, cell, display) => {
            sheets::object(pool, read, id, sheets::Selection::Text(tab, cell, display)).await?
        }
        Target::Cells(id, tab, range) => {
            sheets::object(pool, read, id, sheets::Selection::Range(tab, range)).await?
        }
        Target::Event(id) => {
            let event = calendar::detail(pool, actor, id).await?;
            let revision = event.revision.to_string();
            let (span, next) = read
                .page(&revision, "unicode")?
                .text_span(None, event.description.chars().count())?;
            let description = event
                .description
                .chars()
                .skip(span.start)
                .take(span.len())
                .collect::<String>();
            json!({"type":"event","id":id,"title":event.title,"revision":revision,
                "startDate":event.start_date,"endDate":event.end_date,"startTime":event.start_time,
                "endTime":event.end_time,"timeZone":event.time_zone,"allDay":event.all_day,
                "recurrence":event.recurrence,"repeatUntil":event.repeat_until,"excludedDates":event.excluded_dates,
                "location":event.location,"description":description,"start":span.start,"end":span.end,
                "organizerName":event.organizer_name,"guestCount":event.guests.len(),
                "next":next,"links":{"event":input.path}})
        }
        Target::Candidate(id) => recruiting::candidate(pool, read, id).await?,
        Target::Application(id) => recruiting::application(pool, read, id).await?,
        Target::Applications(id) => recruiting::applications(pool, read, id).await?,
        Target::Job(id) => recruiting::job(pool, read, id).await?,
    };
    read.check(
        result["revision"]
            .as_str()
            .ok_or(ApiError::Unavailable("Missing object revision."))?,
    )?;
    result["path"] = Value::String(input.path);
    Ok(result)
}
