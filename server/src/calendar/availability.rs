//! Public free/busy uses the editor's materialized occurrences. A reader
//! never receives event details or a breakdown of the group's conflicts.
use super::{
    dao,
    model::{FreeSlots, FreeSlotsQuery, FreeWindow},
    schedule::{boundary, clock, date, invalid, zone},
};
use crate::{auth::UserId, http::ApiError};
use axum::http::HeaderMap;
use chrono::{DateTime, Duration, NaiveDate, NaiveTime, SecondsFormat, TimeZone, Utc};
use chrono_tz::Tz;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgConnection, PgPool};
use std::collections::BTreeSet;

const MISSING: ApiError = ApiError::NotFound("Calendar not found.");
const BAD_DAY: &str = "This day does not exist in the selected time zone.";
const LIMIT: usize = 512;

pub(crate) struct CalendarWindow {
    owner: Option<UserId>,
    days: Option<(NaiveDate, NaiveDate)>,
}

impl CalendarWindow {
    pub(crate) fn parse(parts: &[&str]) -> Result<Self, ApiError> {
        let (owner, rest) = match parts {
            ["me", rest @ ..] => (None, rest),
            ["users", id, rest @ ..] => (
                Some(
                    id.parse()
                        .map_err(|_| invalid("Invalid calendar account."))?,
                ),
                rest,
            ),
            _ => return Err(invalid("Use a calendar address.")),
        };
        let days = match rest {
            [] => None,
            ["days", from, to] => Some(date_range(date(from)?, date(to)?)?),
            _ => {
                return Err(invalid(
                    "Use the calendar address or its days/from/to selection.",
                ));
            }
        };
        Ok(Self { owner, days })
    }

    pub(crate) fn user(&self, actor: UserId) -> UserId {
        self.owner.unwrap_or(actor)
    }
}

fn client_zone(headers: &HeaderMap, requested: Option<&str>) -> Result<Tz, ApiError> {
    zone(
        requested
            .or_else(|| headers.get("x-client-time-zone")?.to_str().ok())
            .unwrap_or("UTC"),
    )
}

fn date_range(from: NaiveDate, to: NaiveDate) -> Result<(NaiveDate, NaiveDate), ApiError> {
    if !(1..=31).contains(&(to - from).num_days()) {
        return Err(invalid(
            "Use a calendar range of 1 to 31 days with an exclusive end date.",
        ));
    }
    Ok((from, to))
}

struct Window {
    from: NaiveDate,
    to: NaiveDate,
    zone: Tz,
    days: Vec<(NaiveDate, i64, i64)>,
}

impl Window {
    fn new(zone: Tz, from: NaiveDate, to: NaiveDate) -> Result<Self, ApiError> {
        date_range(from, to)?;
        let mut days = Vec::new();
        let mut start = boundary(zone, from).ok_or_else(|| invalid(BAD_DAY))?;
        for day in from.iter_days().take_while(|d| *d < to) {
            let end = boundary(zone, day.succ_opt().unwrap()).ok_or_else(|| invalid(BAD_DAY))?;
            days.push((day, start, end));
            start = end;
        }
        Ok(Self {
            from,
            to,
            zone,
            days,
        })
    }

    fn stamp(&self, ms: i64) -> String {
        self.zone
            .timestamp_millis_opt(ms)
            .unwrap()
            .to_rfc3339_opts(SecondsFormat::Secs, true)
    }

    async fn busy(
        &self,
        conn: &mut PgConnection,
        users: &[UserId],
    ) -> Result<Vec<(i64, i64)>, ApiError> {
        let start = self.days[0].1;
        let end = self.days.last().unwrap().2;
        let mut intervals = Vec::new();
        for (first, after, lo, hi) in dao::busy_intervals(conn, users, start, end).await? {
            if let (Some(first), Some(after)) = (first, after) {
                // Floating all-day intervals follow local calendar days, not
                // the organizer's zone or a fixed 24-hour duration.
                for &(day, a, b) in &self.days {
                    let d = day.to_string();
                    if d >= first && d < after {
                        intervals.push((a, b));
                    }
                }
            } else if hi > start && lo < end {
                intervals.push((lo.max(start), hi.min(end)));
            }
        }
        Ok(merge(intervals))
    }
}

fn merge(mut ranges: Vec<(i64, i64)>) -> Vec<(i64, i64)> {
    ranges.sort_unstable();
    let mut result: Vec<(i64, i64)> = Vec::new();
    for (start, end) in ranges {
        if let Some(last) = result.last_mut()
            && start <= last.1
        {
            last.1 = last.1.max(end);
        } else {
            result.push((start, end));
        }
    }
    result
}

pub(crate) async fn calendar_view(
    pool: &PgPool,
    actor: UserId,
    headers: &HeaderMap,
    target: CalendarWindow,
) -> Result<Value, ApiError> {
    let user = target.user(actor);
    let tz = client_zone(headers, None)?;
    let today = Utc::now().with_timezone(&tz).date_naive();
    let (from, to) = target.days.unwrap_or((today, today + Duration::days(7)));
    let window = Window::new(tz, from, to)?;
    let mut conn = pool.acquire().await?;
    let name = dao::calendar_name(&mut conn, user).await?.ok_or(MISSING)?;
    let busy = window.busy(&mut conn, &[user]).await?;
    drop(conn);
    if busy.len() > LIMIT {
        return Err(invalid("Too many busy intervals. Select fewer days."));
    }
    let busy: Vec<_> = busy
        .into_iter()
        .map(|(a, b)| {
            json!({
                "start":window.stamp(a), "end":window.stamp(b)
            })
        })
        .collect();
    let mut data = json!({"type":"calendar", "id":user, "name":name, "timeZone":tz.name(),
        "from":from.to_string(), "to":to.to_string(), "busy":busy,
        "links":{"person":format!("sem://people/users/{user}")},"next":null});
    // No hidden event identifiers, modifications or attendee counts in the
    // fingerprint. Editing a private title cannot change this revision.
    data["revision"] = json!(format!("{:x}", Sha256::digest(data.to_string().as_bytes())));
    Ok(data)
}

fn local_time(tz: Tz, day: NaiveDate, time: NaiveTime) -> Result<i64, ApiError> {
    tz.from_local_datetime(&day.and_time(time))
        .earliest()
        .map(|d| d.timestamp_millis())
        .ok_or_else(|| invalid("The requested working time does not exist on this day."))
}

// Half-open intervals admit back-to-back meetings. One pass over the union
// of conflicts yields maximal free windows, not overlapping slot guesses.
fn gaps(start: i64, end: i64, duration: i64, busy: &[(i64, i64)]) -> Vec<(i64, i64)> {
    let mut cursor = start;
    let mut found = Vec::new();
    for &(a, b) in busy {
        if a >= end {
            break;
        }
        if a - cursor >= duration {
            found.push((cursor, a));
        }
        cursor = cursor.max(b);
    }
    if end - cursor >= duration {
        found.push((cursor, end));
    }
    found
}

pub(super) async fn free_slots(
    pool: &PgPool,
    actor: UserId,
    headers: &HeaderMap,
    input: FreeSlotsQuery,
) -> Result<FreeSlots, ApiError> {
    if !(1..=100).contains(&input.calendars.len()) || !(1..=1440).contains(&input.minutes) {
        return Err(invalid(
            "Choose 1 to 100 calendars and a duration of 1 to 1440 minutes.",
        ));
    }
    let users = input
        .calendars
        .iter()
        .map(|path| {
            let normalized = path
                .strip_prefix("sem://calendar/")
                .ok_or_else(|| invalid("Use calendar addresses."))?;
            let target = CalendarWindow::parse(&normalized.split('/').collect::<Vec<_>>())?;
            if target.days.is_some() {
                return Err(invalid(
                    "Use whole calendars and specify the date range once.",
                ));
            }
            Ok(target.user(actor))
        })
        .collect::<Result<BTreeSet<_>, ApiError>>()?
        .into_iter()
        .collect::<Vec<_>>();
    if users.len() != input.calendars.len() {
        return Err(invalid("Include each calendar only once."));
    }
    let tz = client_zone(headers, input.time_zone.as_deref())?;
    let now: DateTime<Utc> = Utc::now();
    let from = input
        .from
        .as_deref()
        .map(date)
        .transpose()?
        .unwrap_or_else(|| now.with_timezone(&tz).date_naive());
    let to = input
        .to
        .as_deref()
        .map(date)
        .transpose()?
        .unwrap_or(from + Duration::days(7));
    let window = Window::new(tz, from, to)?;
    let morning = clock(input.start_time.as_deref().unwrap_or("09:00"))?;
    let evening = input.end_time.as_deref().unwrap_or("18:00");
    let finish = if evening == "24:00" {
        None
    } else {
        Some(clock(evening)?)
    };
    if finish.is_some_and(|t| t <= morning) {
        return Err(invalid("End time must follow start time."));
    }
    let mut conn = pool.acquire().await?;
    if !dao::known_guests(&mut conn, &users).await? {
        return Err(MISSING);
    }
    let busy = window.busy(&mut conn, &users).await?;
    drop(conn);
    let mut windows = Vec::new();
    for &(day, _, midnight) in &window.days {
        let begin = local_time(tz, day, morning)?;
        let start = begin.max((now.timestamp_millis() + 59_999) / 60_000 * 60_000);
        let end = match finish {
            None => midnight,
            Some(t) => local_time(tz, day, t)?,
        };
        for (lo, hi) in gaps(start, end, i64::from(input.minutes) * 60_000, &busy) {
            if windows.len() >= LIMIT {
                return Err(invalid("Too many free windows. Select fewer days."));
            }
            windows.push(FreeWindow {
                start: window.stamp(lo),
                end: window.stamp(hi),
            });
        }
    }
    Ok(FreeSlots {
        from: window.from.to_string(),
        to: window.to.to_string(),
        time_zone: tz.name().into(),
        minutes: input.minutes,
        windows,
    })
}
