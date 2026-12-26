use super::{
    model::{Target, View},
    page::{invalid, text_span},
};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    calendar, documents,
    http::ApiError,
    sheets, talent,
};
use axum::http::HeaderMap;
use serde_json::{Value, json};

pub async fn view(
    assets: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    input: View,
) -> Result<Value, ApiError> {
    let cursor = input.cursor.as_deref();
    if input.path.len() > 256 || cursor.is_some_and(|c| c.is_empty() || c.len() > 128) {
        return Err(invalid());
    }
    let target = Target::parse(&input.path)?;
    let (asset, uri) = target.resource();
    // The outer middleware checks this endpoint's dynamic grants. Also require
    // the source GET's grants and both credential scopes, including on systems
    // which have not yet configured grants on the new object route.
    if headers.contains_key("x-message-test-contact")
        || !access.permits(&["recruitment/api/objects/view".into(), asset.into()])
        || !assets
            .check_access(headers, "GET", &uri, Some((actor, access)))
            .await?
    {
        return Err(ApiError::Forbidden(
            "This object is not available to your account.",
        ));
    }
    let pool = &assets.pool;
    let mut result = match target {
        Target::Messages(target) => target.read(pool, actor, cursor).await?,
        Target::Document(id, selected) => {
            documents::object(pool, actor, id, selected, cursor).await?
        }
        Target::Workbook(id) => sheets::object(pool, actor, id, None, cursor).await?,
        Target::Cells(id, tab, range) => {
            sheets::object(pool, actor, id, Some((tab, range)), cursor).await?
        }
        Target::Event(id) => {
            let event = calendar::detail(pool, actor, id).await?;
            let (span, next) = text_span(
                &format!("e:{id}:{}", event.revision),
                None,
                cursor,
                event.description.chars().count(),
            )?;
            let description = event
                .description
                .chars()
                .skip(span.start)
                .take(span.len())
                .collect::<String>();
            json!({"type":"event","id":id,"title":event.title,"revision":event.revision,
                "startDate":event.start_date,"endDate":event.end_date,"startTime":event.start_time,
                "endTime":event.end_time,"timeZone":event.time_zone,"allDay":event.all_day,
                "recurrence":event.recurrence,"repeatUntil":event.repeat_until,"excludedDates":event.excluded_dates,
                "location":event.location,"description":description,"start":span.start,"end":span.end,
                "organizerName":event.organizer_name,"guestCount":event.guests.len(),
                "next":next,"links":{"event":input.path}})
        }
        Target::Candidate(id) => {
            if cursor.is_some() {
                return Err(invalid());
            }
            let (name, headline, company) = talent::dao::reference(pool, id)
                .await?
                .ok_or(ApiError::NotFound("Candidate not found."))?;
            json!({"type":"candidate","id":id,"name":name,"headline":headline,
                "company":company,"next":null,"links":{"candidate":input.path}})
        }
    };
    result["path"] = json!(input.path);
    Ok(result)
}
