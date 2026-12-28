use super::{model::*, schedule::Interval};
use crate::auth::UserId;
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

const PAGE_LIMIT: usize = 1000;

pub async fn list(
    pool: &PgPool,
    actor: UserId,
    range: &Range,
    from: i64,
    to: i64,
) -> sqlx::Result<EventList> {
    // The two indexed account lookups are disjoint because the organizer
    // cannot be a guest. A join with OR across accounts scans unrelated events.
    // The coarse overlap includes a date-line buffer. The final predicate
    // treats all-day dates as floating and timed values as instants.
    let mut items = sqlx::query_as::<_, Occurrence>(
        "WITH visible AS (
            SELECT id AS event_id, 'organizer'::text AS response
            FROM calendar_events
            WHERE organizer_id=$1 AND $6::text NOT IN ('invited','pending','declined')
            UNION ALL
            SELECT event_id,response FROM calendar_guests
            WHERE user_id=$1 AND CASE $6::text
                WHEN 'organized' THEN false
                WHEN 'invited' THEN true
                WHEN 'pending' THEN response='pending'
                WHEN 'declined' THEN response='declined'
                ELSE response<>'declined' END
         )
         SELECT e.id, e.revision, e.organizer_id, e.title, e.location, e.all_day,
                e.time_zone, e.color, e.recurrence, e.availability,
                to_char(o.start_date, 'YYYY-MM-DD') AS start_date,
                to_char(o.end_date, 'YYYY-MM-DD') AS end_date,
                o.starts_at, o.ends_at, v.response
         FROM visible v
         JOIN calendar_occurrences o ON o.event_id=v.event_id
         JOIN calendar_events e ON e.id=v.event_id
         WHERE int8range(o.starts_at,o.ends_at,'[)') &&
               int8range($2::bigint-172800000,$3::bigint+172800000,'[)')
           AND CASE WHEN e.all_day
                    THEN o.start_date < $5::text::date AND o.end_date >= $4::text::date
                    ELSE o.starts_at < $3 AND o.ends_at > $2 END
           AND ($7::text='' OR position(lower($7) in lower(e.title || ' ' || e.location || ' ' || e.description)) > 0)
         ORDER BY o.starts_at, e.id
         LIMIT $8",
    )
    .bind(actor).bind(from).bind(to).bind(&range.from).bind(&range.to)
    .bind(&range.filter).bind(&range.q).bind(PAGE_LIMIT as i64+1)
    .fetch_all(pool).await?;
    let truncated = items.len() > PAGE_LIMIT;
    items.truncate(PAGE_LIMIT);
    Ok(EventList { items, truncated })
}

pub async fn detail(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
) -> sqlx::Result<Option<Event>> {
    sqlx::query_as::<_, Event>(
        "SELECT e.id, e.revision, e.organizer_id,
                coalesce(nullif(btrim(u.display_name),''),u.email) AS organizer_name,
                e.title, e.location, e.description, e.time_zone, e.all_day, e.recurrence,
                e.color, e.availability, e.excluded_dates,
                to_char(e.start_date,'YYYY-MM-DD') AS start_date,
                to_char(e.end_date,'YYYY-MM-DD') AS end_date,
                to_char(e.start_time,'HH24:MI') AS start_time,
                to_char(e.end_time,'HH24:MI') AS end_time,
                coalesce(to_char(e.repeat_until,'YYYY-MM-DD'),'') AS repeat_until,
                coalesce((SELECT jsonb_agg(jsonb_build_object(
                        'id', g.user_id, 'name',coalesce(nullif(btrim(gu.display_name),''),gu.email),
                        'response', g.response) ORDER BY g.user_id)
                    FROM calendar_guests g JOIN auth_users gu ON g.user_id=gu.id
                    WHERE g.event_id=e.id),'[]'::jsonb) AS guests
         FROM calendar_events e JOIN auth_users u ON e.organizer_id=u.id
         WHERE e.id=$1 AND (e.organizer_id=$2 OR EXISTS (
                 SELECT 1 FROM calendar_guests WHERE event_id=e.id AND user_id=$2))",
    )
    .bind(id).bind(actor).fetch_optional(conn).await
}

// Lock before reading the guest list so the snapshot includes any RSVP that
// committed while waiting for another transaction. Serialize writes per event.
pub async fn lock(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
    owner_only: bool,
) -> sqlx::Result<bool> {
    let row: Option<Uuid> = sqlx::query_scalar(
        "SELECT id FROM calendar_events e WHERE id=$1 AND
           (e.organizer_id=$2 OR (NOT $3 AND EXISTS (
              SELECT 1 FROM calendar_guests WHERE event_id=e.id AND user_id=$2)))
         FOR UPDATE",
    )
    .bind(id)
    .bind(actor)
    .bind(owner_only)
    .fetch_optional(conn)
    .await?;
    Ok(row.is_some())
}

pub async fn known_guests(conn: &mut PgConnection, users: &[UserId]) -> sqlx::Result<bool> {
    let count: i64 =
        sqlx::query_scalar("SELECT count(*) FROM workspace_users WHERE id=ANY($1::text[])")
            .bind(users)
            .fetch_one(conn)
            .await?;
    Ok(count == users.len() as i64)
}

pub async fn reserve(
    conn: &mut PgConnection,
    organizer: UserId,
    key: Uuid,
    id: Uuid,
    fingerprint: &[u8],
) -> sqlx::Result<Option<(Uuid, Vec<u8>)>> {
    let inserted = sqlx::query(
        "INSERT INTO calendar_creation_receipts(organizer_id,request_id,event_id,fingerprint)
         VALUES($1,$2,$3,$4) ON CONFLICT (organizer_id,request_id) DO NOTHING",
    )
    .bind(organizer)
    .bind(key)
    .bind(id)
    .bind(fingerprint)
    .execute(&mut *conn)
    .await?;
    if inserted.rows_affected() == 1 {
        return Ok(None);
    }
    sqlx::query_as(
        "SELECT event_id,fingerprint FROM calendar_creation_receipts
         WHERE organizer_id=$1 AND request_id=$2",
    )
    .bind(organizer)
    .bind(key)
    .fetch_one(conn)
    .await
    .map(Some)
}

pub async fn save(
    conn: &mut PgConnection,
    organizer: UserId,
    id: Uuid,
    input: &Input,
    exclusions: &[String],
) -> sqlx::Result<()> {
    sqlx::query_scalar::<_,Uuid>(
        "INSERT INTO calendar_events(
             id,organizer_id,title,location,description,start_date,end_date,start_time,end_time,
             time_zone,all_day,recurrence,repeat_until,color,availability,excluded_dates)
         VALUES($1,$2,$3,$4,$5,$6::text::date,$7::text::date,$8::text::time,$9::text::time,
                $10,$11,$12,nullif($13::text,'')::date,$14,$15,$16)
         ON CONFLICT (id) DO UPDATE SET
             title=excluded.title, location=excluded.location, description=excluded.description,
             start_date=excluded.start_date, end_date=excluded.end_date,
             start_time=excluded.start_time, end_time=excluded.end_time,
             time_zone=excluded.time_zone, all_day=excluded.all_day, recurrence=excluded.recurrence,
             repeat_until=excluded.repeat_until, color=excluded.color, availability=excluded.availability,
             excluded_dates=excluded.excluded_dates, revision=calendar_events.revision+1, updated_at=now()
         WHERE calendar_events.organizer_id=$2 AND calendar_events.revision=$17
         RETURNING id",
    )
    .bind(id).bind(organizer).bind(&input.title).bind(&input.location)
    .bind(&input.description).bind(&input.start_date).bind(&input.end_date)
    .bind(&input.start_time).bind(&input.end_time).bind(&input.time_zone)
    .bind(input.all_day).bind(&input.recurrence).bind(&input.repeat_until)
    .bind(&input.color).bind(&input.availability).bind(exclusions).bind(input.expected_revision)
    .fetch_one(conn).await?;
    Ok(())
}

pub async fn sync_guests(
    conn: &mut PgConnection,
    id: Uuid,
    guests: &[UserId],
    reset: bool,
) -> sqlx::Result<()> {
    sqlx::query(
        "DELETE FROM calendar_guests WHERE event_id=$1
          AND ($3 OR NOT (user_id=ANY($2::text[])))",
    )
    .bind(id)
    .bind(guests)
    .bind(reset)
    .execute(&mut *conn)
    .await?;
    sqlx::query(
        "INSERT INTO calendar_guests (event_id,user_id)
         SELECT $1, guest_id FROM unnest($2::text[]) AS guest_id
         ON CONFLICT (event_id,user_id) DO NOTHING",
    )
    .bind(id)
    .bind(guests)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn replace_occurrences(
    conn: &mut PgConnection,
    id: Uuid,
    occurrences: &[Interval],
) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM calendar_occurrences WHERE event_id=$1")
        .bind(id)
        .execute(&mut *conn)
        .await?;
    sqlx::query(
        "INSERT INTO calendar_occurrences(event_id,start_date,end_date,starts_at,ends_at)
         SELECT $1,first_day::date,last_day::date,starts_at,ends_at
         FROM unnest($2::text[],$3::text[],$4::bigint[],$5::bigint[])
         AS i(first_day,last_day,starts_at,ends_at)",
    )
    .bind(id)
    .bind(
        occurrences
            .iter()
            .map(|o| o.date.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(
        occurrences
            .iter()
            .map(|o| o.last_date.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(occurrences.iter().map(|o| o.start).collect::<Vec<_>>())
    .bind(occurrences.iter().map(|o| o.end).collect::<Vec<_>>())
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn skip(conn: &mut PgConnection, id: Uuid, day: &str) -> sqlx::Result<bool> {
    let removed = sqlx::query(
        "DELETE FROM calendar_occurrences WHERE event_id=$1 AND start_date=$2::text::date
          AND EXISTS (SELECT 1 FROM calendar_occurrences WHERE event_id=$1 AND start_date<>$2::text::date)",
    )
    .bind(id).bind(day).execute(&mut *conn).await?;
    if removed.rows_affected() == 0 {
        return Ok(false);
    }
    sqlx::query(
        "UPDATE calendar_events SET revision=revision+1, updated_at=now(),
                excluded_dates=array_append(excluded_dates,$2::text) WHERE id=$1",
    )
    .bind(id)
    .bind(day)
    .execute(conn)
    .await?;
    Ok(true)
}

pub async fn delete(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM calendar_events WHERE id=$1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn reply(
    conn: &mut PgConnection,
    actor: UserId,
    id: Uuid,
    input: &Reply,
) -> sqlx::Result<bool> {
    let updated = sqlx::query(
        "UPDATE calendar_guests SET response=$3, responded_at=now()
         WHERE event_id=$1 AND user_id=$2 AND response=$4",
    )
    .bind(id)
    .bind(actor)
    .bind(&input.response)
    .bind(&input.expected_response)
    .execute(conn)
    .await?;
    Ok(updated.rows_affected() == 1)
}

// The event editor and semantic calendar must agree about organizers,
// accepted/pending guests, exclusions and transparent events. The latter
// never selects an event ID, title, response or another guest's identity.
const BUSY: &str = "people AS (
            SELECT id AS event_id, organizer_id AS account FROM calendar_events
                WHERE organizer_id=ANY($1)
            UNION ALL
            SELECT event_id, user_id FROM calendar_guests
                WHERE user_id=ANY($1) AND response<>'declined'
         ), busy AS MATERIALIZED (
            SELECT p.account, e.all_day, o.start_date, o.end_date, o.starts_at, o.ends_at
            FROM people p
            JOIN calendar_occurrences o ON o.event_id=p.event_id
            JOIN calendar_events e ON e.id=p.event_id
            CROSS JOIN bounds b
            WHERE e.id IS DISTINCT FROM $2 AND e.availability='busy'
              AND int8range(o.starts_at,o.ends_at,'[)') && int8range(b.lo,b.hi,'[)')
         )";

pub(super) async fn calendar_name(
    conn: &mut PgConnection,
    user: UserId,
) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar(
        "SELECT coalesce(nullif(btrim(display_name),''),id)
         FROM workspace_users WHERE id=$1",
    )
    .bind(user)
    .fetch_optional(conn)
    .await
}

pub(super) async fn busy_intervals(
    conn: &mut PgConnection,
    users: &[UserId],
    start: i64,
    end: i64,
) -> sqlx::Result<Vec<(Option<String>, Option<String>, i64, i64)>> {
    // Union across the entire group before leaving Postgres. All-day labels
    // float with the viewing zone, so merge those in date space separately.
    sqlx::query_as(&format!(
        "WITH bounds AS (SELECT $3::bigint-172800000 AS lo, $4::bigint+172800000 AS hi),
          {BUSY}, timed AS (
            SELECT unnest(range_agg(int8range(starts_at,ends_at,'[)'))) AS r
            FROM busy WHERE NOT all_day
          ), floating AS (
            SELECT unnest(range_agg(daterange(start_date,end_date,'[]'))) AS r
            FROM busy WHERE all_day
          )
          SELECT NULL::text, NULL::text, lower(r), upper(r) FROM timed
          UNION ALL
          SELECT lower(r)::text, upper(r)::text, 0::bigint, 0::bigint FROM floating"
    ))
    .bind(users)
    .bind(Option::<Uuid>::None)
    .bind(start)
    .bind(end)
    .fetch_all(conn)
    .await
}

pub async fn busy_slots(
    conn: &mut PgConnection,
    users: &[UserId],
    exclude: Option<Uuid>,
    slots: &[(Interval, Slot)],
    all_day: bool,
) -> sqlx::Result<Vec<(i64, UserId)>> {
    // Bound the occurrence scan once across all suggestions, then compare
    // slots against that small busy set. Avoid probing events for every slot.
    // Free events, declined invitations and touching intervals do not block.
    sqlx::query_as(&format!(
        "WITH slots AS MATERIALIZED (
            SELECT num-1 AS ordinal, first_ms, last_ms, first_day::date AS first_day,
                   last_day::date - ends_at_midnight::int AS last_day
            FROM unnest($3::bigint[], $4::bigint[], $5::text[], $6::text[], $7::boolean[])
                WITH ORDINALITY AS s(first_ms,last_ms,first_day,last_day,ends_at_midnight,num)
         ), bounds AS (
            SELECT min(first_ms)-172800000 AS lo, max(last_ms)+172800000 AS hi FROM slots
         ), {BUSY}
         SELECT DISTINCT slot.ordinal, b.account
         FROM slots slot JOIN busy b
           ON CASE WHEN b.all_day
                   THEN b.end_date>=slot.first_day AND b.start_date<=slot.last_day
                   ELSE b.starts_at<slot.last_ms AND b.ends_at>slot.first_ms END
         ORDER BY 1, 2",
    ))
    .bind(users)
    .bind(exclude)
    .bind(slots.iter().map(|(i, _)| i.start).collect::<Vec<_>>())
    .bind(slots.iter().map(|(i, _)| i.end).collect::<Vec<_>>())
    .bind(
        slots
            .iter()
            .map(|(i, _)| i.date.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(
        slots
            .iter()
            .map(|(i, _)| i.last_date.as_str())
            .collect::<Vec<_>>(),
    )
    .bind(
        slots
            .iter()
            .map(|(_, s)| !all_day && s.end_time == "00:00")
            .collect::<Vec<_>>(),
    )
    .fetch_all(conn)
    .await
}
