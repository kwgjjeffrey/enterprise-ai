use super::{
    dao,
    model::*,
    schedule::{self, invalid},
};
use crate::{
    auth::UserId,
    http::{ApiError, text},
    realtime,
};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use std::collections::BTreeSet;
use uuid::Uuid;

const NOT_FOUND: ApiError = ApiError::NotFound("Event not found.");
const STALE: ApiError =
    ApiError::Conflict("The event changed. Reload its latest version before continuing.");

fn validate_guests(actor: UserId, guests: &mut [UserId]) -> Result<(), ApiError> {
    if guests.len() > 100 {
        return Err(invalid("Invite up to 100 people."));
    }
    guests.sort_unstable();
    if guests.contains(&actor) || guests.windows(2).any(|pair| pair[0] == pair[1]) {
        return Err(invalid(
            "Invite each guest once. The organizer is already attending.",
        ));
    }
    Ok(())
}

fn validate(actor: UserId, id: Option<Uuid>, input: &mut Input) -> Result<(), ApiError> {
    text(&mut input.title, "Title", 240, true)?;
    text(&mut input.location, "Location", 512, false)?;
    text(&mut input.description, "Description", 12000, false)?;
    if [&input.title, &input.location, &input.description]
        .iter()
        .any(|s| s.contains('\0'))
    {
        return Err(invalid("Remove unsupported control characters."));
    }
    validate_guests(actor, &mut input.guest_ids)?;
    if input.color.is_empty() {
        input.color = "jade".into();
    }
    if !matches!(
        input.color.as_str(),
        "jade" | "blue" | "violet" | "coral" | "amber" | "rose" | "slate"
    ) {
        return Err(invalid("Choose an event color."));
    }
    if input.recurrence.is_empty() {
        input.recurrence = "none".into();
    }
    if input.availability.is_empty() {
        input.availability = "busy".into();
    }
    if !matches!(input.availability.as_str(), "free" | "busy") {
        return Err(invalid("Set availability to busy or free."));
    }
    if input.all_day {
        input.start_time = "00:00".into();
        input.end_time = "00:00".into();
    }
    if id.is_some() && input.request_id.is_some() {
        return Err(invalid("Use a creation request ID only for new events."));
    }
    if id.is_some() != input.expected_revision.is_some() {
        return Err(invalid(
            "Supply the current revision only for an existing event.",
        ));
    }
    Ok(())
}

pub async fn list(pool: &PgPool, actor: UserId, mut range: Range) -> Result<EventList, ApiError> {
    let (from, to) = schedule::window(&range.from, &range.to, &range.time_zone)?;
    text(&mut range.q, "Search", 120, false)?;
    if range.q.contains('\0')
        || !matches!(
            range.filter.as_str(),
            "" | "all" | "organized" | "invited" | "pending" | "declined"
        )
    {
        return Err(invalid("Choose a valid calendar filter."));
    }
    Ok(dao::list(pool, actor, &range, from, to).await?)
}

pub async fn detail(pool: &PgPool, actor: UserId, id: Uuid) -> Result<Event, ApiError> {
    let mut conn = pool.acquire().await?;
    dao::detail(&mut conn, actor, id).await?.ok_or(NOT_FOUND)
}

async fn lock(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
    owner_only: bool,
    revision: i64,
) -> Result<Event, ApiError> {
    if !dao::lock(conn, actor, id, owner_only).await? {
        return Err(NOT_FOUND);
    }
    let event = dao::detail(conn, actor, id).await?.ok_or(NOT_FOUND)?;
    if event.revision != revision {
        return Err(STALE);
    }
    Ok(event)
}

async fn check_accounts(conn: &mut PgConnection, guests: &[UserId]) -> Result<(), ApiError> {
    if !guests.is_empty() && !dao::known_guests(conn, guests).await? {
        return Err(invalid(
            "One or more guests are no longer in the directory.",
        ));
    }
    Ok(())
}

fn rescheduled(event: &Event, input: &Input) -> bool {
    event.start_date != input.start_date
        || event.end_date != input.end_date
        || event.start_time != input.start_time
        || event.end_time != input.end_time
        || event.time_zone != input.time_zone
        || event.all_day != input.all_day
        || event.recurrence != input.recurrence
        || event.repeat_until != input.repeat_until
}

pub async fn save(
    pool: &PgPool,
    actor: UserId,
    existing: Option<Uuid>,
    mut input: Input,
) -> Result<Event, ApiError> {
    validate(actor, existing, &mut input)?;
    let id = existing.unwrap_or_else(Uuid::new_v4);
    let mut tx = pool.begin().await?;
    let mut previous = None;
    if let Some(revision) = input.expected_revision {
        previous = Some(lock(&mut tx, actor, id, true, revision).await?);
    } else if let Some(key) = input.request_id {
        let hash = Sha256::digest(
            serde_json::to_vec(&input)
                .map_err(|_| invalid("Could not read the proposed event."))?,
        );
        if let Some((saved_id, saved_hash)) = dao::reserve(&mut tx, actor, key, id, &hash).await? {
            if hash[..] != saved_hash {
                return Err(ApiError::Conflict(
                    "This creation request was already used for another event.",
                ));
            }
            let replay = dao::detail(&mut tx, actor, saved_id)
                .await?
                .ok_or(ApiError::Conflict(
                    "This event was already created and later cancelled.",
                ))?;
            tx.commit().await?;
            return Ok(replay);
        }
    }
    check_accounts(&mut tx, &input.guest_ids).await?;
    let reset = previous
        .as_ref()
        .is_some_and(|event| rescheduled(event, &input));
    let exclusions: &[String] = previous
        .as_ref()
        .filter(|old| old.start_date == input.start_date && old.recurrence == input.recurrence)
        .map_or(&[], |event| event.excluded_dates.as_slice());
    let occurrences = if previous.is_none() || reset {
        Some(schedule::expand(&input, exclusions)?)
    } else {
        None
    };
    dao::save(&mut tx, actor, id, &input, exclusions).await?;
    dao::sync_guests(&mut tx, id, &input.guest_ids, reset).await?;
    if let Some(occurrences) = occurrences {
        dao::replace_occurrences(&mut tx, id, &occurrences).await?;
    }
    let saved = dao::detail(&mut tx, actor, id).await?.ok_or(NOT_FOUND)?;
    // Removed invitees also discard old list entries and open details.
    let mut recipients = saved.participants();
    if let Some(old) = previous {
        recipients.extend(old.participants());
        recipients.sort_unstable();
        recipients.dedup();
    }
    realtime::notify(&mut tx, "calendar", id, &recipients).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn cancel(pool: &PgPool, actor: UserId, id: Uuid, input: Cancel) -> Result<(), ApiError> {
    let mut tx = pool.begin().await?;
    let old = lock(&mut tx, actor, id, true, input.expected_revision).await?;
    dao::delete(&mut tx, id).await?;
    realtime::notify(&mut tx, "calendar", id, &old.participants()).await?;
    tx.commit().await?;
    Ok(())
}

pub async fn skip(pool: &PgPool, actor: UserId, id: Uuid, input: Skip) -> Result<Event, ApiError> {
    schedule::date(&input.occurrence_date)?;
    let mut tx = pool.begin().await?;
    let old = lock(&mut tx, actor, id, true, input.expected_revision).await?;
    if old.recurrence == "none" || !dao::skip(&mut tx, id, &input.occurrence_date).await? {
        return Err(invalid(
            "Select an existing occurrence. To remove the last one, cancel the series.",
        ));
    }
    let saved = dao::detail(&mut tx, actor, id).await?.ok_or(NOT_FOUND)?;
    realtime::notify(&mut tx, "calendar", id, &old.participants()).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn reply(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    input: Reply,
) -> Result<Event, ApiError> {
    if !matches!(
        input.response.as_str(),
        "accepted" | "declined" | "tentative"
    ) {
        return Err(invalid("Choose Yes, Maybe or No."));
    }
    let mut tx = pool.begin().await?;
    let old = lock(&mut tx, actor, id, false, input.expected_revision).await?;
    if old.organizer_id == actor {
        return Err(ApiError::Forbidden("Only invited guests can respond."));
    }
    // A reply checks only this guest's last answer and the organizer revision.
    // Simultaneous responses by different guests never invalidate each other.
    if !dao::reply(&mut tx, actor, id, &input).await? {
        return Err(STALE);
    }
    let saved = dao::detail(&mut tx, actor, id).await?.ok_or(NOT_FOUND)?;
    realtime::notify(&mut tx, "calendar", id, &old.participants()).await?;
    tx.commit().await?;
    Ok(saved)
}

pub async fn availability(
    pool: &PgPool,
    actor: UserId,
    mut input: AvailabilityQuery,
) -> Result<Availability, ApiError> {
    validate_guests(actor, &mut input.guest_ids)?;
    let slots = schedule::candidates(&input)?;
    let mut conn = pool.acquire().await?;
    check_accounts(&mut conn, &input.guest_ids).await?;
    if let Some(id) = input.exclude_event_id {
        dao::detail(&mut conn, actor, id)
            .await?
            .filter(|e| e.organizer_id == actor)
            .ok_or(NOT_FOUND)?;
    }
    input.guest_ids.push(actor);
    let overlaps = dao::busy_slots(
        &mut conn,
        &input.guest_ids,
        input.exclude_event_id,
        &slots,
        input.all_day,
    )
    .await?;
    let busy: Vec<_> = overlaps
        .iter()
        .filter(|(index, _)| *index == 0)
        .map(|(_, user)| *user)
        .collect();
    let occupied: BTreeSet<_> = overlaps.into_iter().map(|(index, _)| index).collect();
    let alternatives = if busy.is_empty() {
        vec![]
    } else {
        slots
            .into_iter()
            .enumerate()
            .skip(1)
            .filter(|(index, _)| !occupied.contains(&(*index as i64)))
            .take(3)
            .map(|(_, (_, slot))| slot)
            .collect()
    };
    Ok(Availability { busy, alternatives })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn account_identity_and_revisions_are_not_user_supplied_authority() {
        let actor: UserId = "alice".parse().unwrap();
        let mut input: Input = serde_json::from_value(serde_json::json!({
            "title":" Planning ","startDate":"2026-12-25","endDate":"2026-12-25",
            "startTime":"09:00","endTime":"10:00","timeZone":"UTC"
        }))
        .unwrap();
        assert!(validate(actor, None, &mut input).is_ok());
        assert_eq!(input.title, "Planning");
        assert!(validate(actor, Some(Uuid::new_v4()), &mut input).is_err());
        input.guest_ids = vec![actor];
        assert!(validate(actor, None, &mut input).is_err());
        input.guest_ids = vec!["bob".parse().unwrap(); 2];
        assert!(validate(actor, None, &mut input).is_err());
        let mut spoof = serde_json::to_value(input).unwrap();
        spoof["organizerId"] = serde_json::json!("bob");
        assert!(serde_json::from_value::<Input>(spoof).is_err());
    }
}
