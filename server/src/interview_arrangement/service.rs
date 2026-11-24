use super::{
    dao,
    model::{Input, Record},
};
use crate::http::{ApiError, text};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
pub fn timestamp(value: i64) -> Result<(), ApiError> {
    if !(0..=253_402_300_799_999).contains(&value) {
        return Err(ApiError::Invalid("Enter a valid date and time.".into()));
    }
    Ok(())
}
pub fn validate(input: &mut Input) -> Result<(), ApiError> {
    text(&mut input.title, "Title", 180, true)?;
    text(&mut input.notes, "Notes", 12000, false)?;
    if input.mode.is_empty() {
        input.mode = "on_site".into();
    }
    if !["on_site", "remote"].contains(&input.mode.as_str()) {
        return Err(ApiError::Invalid("Invalid interview mode.".into()));
    }
    if !["scheduled", "completed", "cancelled"].contains(&input.status.as_str()) {
        return Err(ApiError::Invalid("Invalid interview status.".into()));
    }
    timestamp(input.scheduled_at)?;
    if let Some(end) = input.ends_at {
        timestamp(end)?;
        if end <= input.scheduled_at {
            return Err(ApiError::Invalid("End time must follow start time.".into()));
        }
    }
    text(&mut input.location, "Location", 500, false)?;
    text(&mut input.time_zone, "Time zone", 120, false)?;
    text(&mut input.building, "Building", 180, false)?;
    text(&mut input.floor, "Floor", 180, false)?;
    text(&mut input.meeting_room, "Meeting room", 180, false)?;
    text(&mut input.minutes, "Interview minutes", 12000, false)?;
    Ok(())
}
async fn identify(pool: &PgPool, input: &mut Input) -> Result<(), ApiError> {
    let (id, name) =
        crate::auth::access::person(pool, input.interviewer_id, &input.interviewer).await?;
    input.interviewer_id = Some(id);
    input.interviewer = name;
    Ok(())
}
pub async fn list(pool: &PgPool, app: Uuid) -> Result<Vec<Record>, ApiError> {
    crate::application::require_exists(pool, app).await?;
    Ok(dao::list(pool, app).await?)
}
pub async fn create(
    pool: &PgPool,
    app: Uuid,
    actor: Option<crate::auth::UserId>,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    identify(pool, &mut input).await?;
    if input.status == "completed" {
        return Err(ApiError::Invalid(
            "Record interview feedback to complete an arrangement.".into(),
        ));
    }
    let mut tx = pool.begin().await?;
    crate::application::require_locked(&mut tx, app).await?;
    if !crate::auth::access::application_job_member(&mut tx, actor, app).await? {
        return Err(ApiError::NotFound("Application not found."));
    }
    let record = dao::insert(&mut tx, app, &input, actor).await?;
    if input.save_to_job {
        crate::job::dao::add_interviewer_default(
            &mut tx,
            app,
            input.interviewer_id.expect("identified"),
        )
        .await?;
    }
    tx.commit().await?;
    Ok(record)
}
pub async fn update(
    pool: &PgPool,
    app: Uuid,
    id: Uuid,
    actor: Option<crate::auth::UserId>,
    mut input: Input,
) -> Result<Record, ApiError> {
    validate(&mut input)?;
    identify(pool, &mut input).await?;
    if input.save_to_job {
        return Err(ApiError::Invalid(
            "Save to job is available only when creating an interview.".into(),
        ));
    }
    let mut tx = pool.begin().await?;
    let old = dao::lock(&mut tx, app, id)
        .await?
        .ok_or(ApiError::NotFound("Interview arrangement not found."))?;
    require_editor(&mut tx, actor, &old).await?;
    if old.status == "completed" || input.status == "completed" {
        return Err(ApiError::Conflict(
            "Completed arrangements are linked to interview feedback.",
        ));
    }
    let record = dao::update(&mut tx, app, id, &input).await?;
    tx.commit().await?;
    Ok(record)
}
pub async fn save_minutes(
    pool: &PgPool,
    app: Uuid,
    id: Uuid,
    actor: Option<crate::auth::UserId>,
    mut minutes: String,
) -> Result<(), ApiError> {
    text(&mut minutes, "Interview minutes", 12000, false)?;
    let mut tx = pool.begin().await?;
    let arrangement = dao::lock(&mut tx, app, id)
        .await?
        .ok_or(ApiError::NotFound("Interview arrangement not found."))?;
    require_editor(&mut tx, actor, &arrangement).await?;
    if !dao::save_minutes(&mut tx, app, id, &minutes).await? {
        return Err(ApiError::NotFound("Interview arrangement not found."));
    }
    tx.commit().await?;
    Ok(())
}
pub async fn completed_for_feedback(
    conn: &mut PgConnection,
    app: Uuid,
    title: &str,
    interviewer: crate::auth::UserId,
    name: &str,
    occurred_at: i64,
    actor: Option<crate::auth::UserId>,
) -> Result<Uuid, ApiError> {
    let input = Input {
        title: title.into(),
        interviewer: name.into(),
        interviewer_id: Some(interviewer),
        scheduled_at: occurred_at,
        location: "Not specified".into(),
        status: "completed".into(),
        mode: "on_site".into(),
        ..Input::default()
    };
    Ok(dao::insert(conn, app, &input, actor).await?.id)
}

pub async fn require_editor(
    conn: &mut PgConnection,
    actor: Option<crate::auth::UserId>,
    arrangement: &Record,
) -> Result<(), ApiError> {
    if actor == Some(arrangement.interviewer_id)
        || (actor.is_some() && actor == arrangement.arranged_by)
        || crate::auth::access::application_job_member(conn, actor, arrangement.application_id)
            .await?
    {
        return Ok(());
    }
    Err(ApiError::NotFound("Interview arrangement not found."))
}
