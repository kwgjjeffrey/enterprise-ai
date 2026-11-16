use super::{
    dao,
    model::{Activity, ActivityDetails, ActivityInput, ArrangementStatus},
};
use crate::http::{ApiError, text};
use sqlx::PgPool;
use uuid::Uuid;

const APP_MISSING: ApiError = ApiError::NotFound("Application not found.");

pub async fn list(pool: &PgPool, app_id: Uuid) -> Result<Vec<Activity>, ApiError> {
    if !dao::application_exists(pool, app_id).await? {
        return Err(APP_MISSING);
    }
    Ok(dao::list(pool, app_id).await?)
}

pub async fn create(
    pool: &PgPool,
    app_id: Uuid,
    mut input: ActivityInput,
) -> Result<Activity, ApiError> {
    validate(&mut input)?;
    let mut tx = pool.begin().await?;
    if !dao::lock_application(&mut tx, app_id).await? {
        return Err(APP_MISSING);
    }
    match &input.details {
        ActivityDetails::Interview {
            interviewer,
            interviewer_id,
            occurred_at,
            ..
        } => {
            if let Some(id) = input.arrangement_id {
                let scheduled = dao::lock(&mut tx, app_id, id)
                    .await?
                    .ok_or(ApiError::NotFound(
                        "Interview arrangement not found for this application.",
                    ))?;
                let ActivityDetails::InterviewArrangement {
                    interviewer: assigned,
                    interviewer_id: assigned_id,
                    scheduled_at,
                    location,
                    status: ArrangementStatus::Scheduled,
                    mode,
                    ends_at,
                    time_zone,
                    building,
                    floor,
                    meeting_room,
                    minutes,
                } = scheduled.details.0
                else {
                    return Err(ApiError::Conflict(
                        "Feedback can only be recorded for a scheduled interview.",
                    ));
                };
                dao::update(
                    &mut tx,
                    id,
                    ActivityInput {
                        save_to_job: false,
                        title: scheduled.title,
                        notes: scheduled.notes,
                        arrangement_id: None,
                        details: ActivityDetails::InterviewArrangement {
                            interviewer: assigned,
                            interviewer_id: assigned_id,
                            scheduled_at,
                            location,
                            status: ArrangementStatus::Completed,
                            mode,
                            ends_at,
                            time_zone,
                            building,
                            floor,
                            meeting_room,
                            minutes,
                        },
                    },
                )
                .await?;
            } else {
                // Recording feedback directly still creates a completed arrangement in the same transaction.
                let arrangement = dao::insert(
                    &mut tx,
                    app_id,
                    ActivityInput {
                        save_to_job: false,
                        title: input.title.clone(),
                        notes: String::new(),
                        arrangement_id: None,
                        details: ActivityDetails::InterviewArrangement {
                            interviewer: interviewer.clone(),
                            interviewer_id: *interviewer_id,
                            scheduled_at: *occurred_at,
                            location: String::new(),
                            status: ArrangementStatus::Completed,
                            mode: String::new(),
                            ends_at: None,
                            time_zone: String::new(),
                            building: String::new(),
                            floor: String::new(),
                            meeting_room: String::new(),
                            minutes: String::new(),
                        },
                    },
                )
                .await?;
                input.arrangement_id = Some(arrangement.id);
            }
        }
        ActivityDetails::InterviewArrangement {
            status: ArrangementStatus::Scheduled,
            ..
        } if input.arrangement_id.is_none() => {}
        ActivityDetails::InterviewArrangement { .. } => {
            return Err(ApiError::Invalid(
                "New arrangements must be scheduled.".to_owned(),
            ));
        }
        _ if input.arrangement_id.is_some() => {
            return Err(ApiError::Invalid(
                "Only interview feedback can reference an arrangement.".to_owned(),
            ));
        }
        _ => {}
    }
    if input.save_to_job {
        if let ActivityDetails::InterviewArrangement {
            interviewer_id: Some(id),
            ..
        } = &input.details
        {
            sqlx::query("UPDATE jobs SET interviewer_ids=CASE WHEN $2=ANY(interviewer_ids) THEN interviewer_ids ELSE array_append(interviewer_ids,$2) END,updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)")
                .bind(app_id).bind(id).execute(&mut *tx).await?;
        } else {
            return Err(ApiError::Invalid(
                "Save to job is available when scheduling an interview.".into(),
            ));
        }
    }
    let activity = dao::insert(&mut tx, app_id, input).await?;
    tx.commit().await?;
    Ok(activity)
}

pub async fn update(
    pool: &PgPool,
    app_id: Uuid,
    id: Uuid,
    mut input: ActivityInput,
) -> Result<Activity, ApiError> {
    if input.save_to_job {
        return Err(ApiError::Invalid(
            "Save to job is available only when creating an interview.".into(),
        ));
    }
    validate(&mut input)?;
    let mut tx = pool.begin().await?;
    let previous = dao::lock(&mut tx, app_id, id)
        .await?
        .ok_or(ApiError::NotFound("Activity not found."))?;
    if let (
        ActivityDetails::ResumeEvaluation {
            reviewer_id: old, ..
        },
        ActivityDetails::ResumeEvaluation {
            reviewer_id: new, ..
        },
    ) = (&previous.details.0, &input.details)
        && old != new
    {
        return Err(ApiError::Conflict(
            "Only the original evaluator can edit this evaluation.",
        ));
    }
    if std::mem::discriminant(&previous.details.0) != std::mem::discriminant(&input.details)
        || input.arrangement_id != previous.arrangement_id
    {
        return Err(ApiError::Invalid(
            "The activity type and interview link cannot be changed.".to_owned(),
        ));
    }
    if matches!(
        previous.details.0,
        ActivityDetails::InterviewArrangement {
            status: ArrangementStatus::Completed,
            ..
        }
    ) || matches!(
        input.details,
        ActivityDetails::InterviewArrangement {
            status: ArrangementStatus::Completed,
            ..
        }
    ) {
        return Err(ApiError::Conflict(
            "Completed arrangements are linked to interview feedback.",
        ));
    }
    if let (
        ActivityDetails::InterviewArrangement { minutes: old, .. },
        ActivityDetails::InterviewArrangement { minutes: new, .. },
    ) = (&previous.details.0, &mut input.details)
    {
        *new = old.clone();
    }
    let activity = dao::update(&mut tx, id, input).await?;
    tx.commit().await?;
    Ok(activity)
}

pub(super) fn validate(input: &mut ActivityInput) -> Result<(), ApiError> {
    text(&mut input.title, "Activity title", 180, true)?;
    text(&mut input.notes, "Notes", 12_000, false)?;
    match &mut input.details {
        ActivityDetails::ResumeEvaluation {
            reviewer,
            outcome,
            reasons,
            ..
        } => {
            if !matches!(
                outcome,
                super::model::Recommendation::Yes | super::model::Recommendation::No
            ) {
                return Err(ApiError::Invalid("Decision must be Yes or No.".into()));
            }
            if reasons.len() > 30 {
                return Err(ApiError::Invalid("Choose at most 30 reasons.".into()));
            }
            for reason in reasons.iter_mut() {
                text(reason, "Reason", 120, true)?;
            }
            reasons.sort();
            reasons.dedup();
            text(reviewer, "Reviewer", 120, true)
        }
        ActivityDetails::Test { score, .. } => {
            if score.is_some_and(|score| !(0..=100).contains(&score)) {
                return Err(ApiError::Invalid(
                    "Score must be between 0 and 100.".to_owned(),
                ));
            }
            Ok(())
        }
        ActivityDetails::InterviewArrangement {
            interviewer,
            scheduled_at,
            location,
            mode,
            ends_at,
            time_zone,
            building,
            floor,
            meeting_room,
            minutes,
            ..
        } => {
            if !["", "on_site", "remote"].contains(&mode.as_str()) {
                return Err(ApiError::Invalid("Invalid interview mode.".into()));
            }
            if let Some(end) = ends_at {
                validate_timestamp(*end)?;
                if *end <= *scheduled_at {
                    return Err(ApiError::Invalid("End time must follow start time.".into()));
                }
            }
            text(time_zone, "Time zone", 120, false)?;
            text(building, "Building", 180, false)?;
            text(floor, "Floor", 180, false)?;
            text(meeting_room, "Meeting room", 180, false)?;
            text(minutes, "Interview minutes", 12000, false)?;
            text(interviewer, "Interviewer", 120, true)?;
            text(location, "Location or meeting link", 500, false)?;
            validate_timestamp(*scheduled_at)
        }
        ActivityDetails::Interview {
            interviewer,
            occurred_at,
            ..
        } => {
            text(interviewer, "Interviewer", 120, true)?;
            validate_timestamp(*occurred_at)
        }
        ActivityDetails::Offer { terms, .. } => text(terms, "Offer terms", 12_000, false),
    }
}

fn validate_timestamp(timestamp: i64) -> Result<(), ApiError> {
    if !(0..=253_402_300_799_999).contains(&timestamp) {
        return Err(ApiError::Invalid("Enter a valid date and time.".to_owned()));
    }
    Ok(())
}

pub async fn assign_tasks(
    pool: &PgPool,
    actor: Uuid,
    mut input: super::model::EvaluationBatch,
) -> Result<Vec<Uuid>, ApiError> {
    crate::auth::access::application(pool, actor, input.application_id).await?;
    input.assignee_ids.extend(input.assignee_id);
    input.assignee_ids.sort();
    input.assignee_ids.dedup();
    if input.assignee_ids.is_empty() {
        return Err(ApiError::Invalid("Select at least one evaluator.".into()));
    }
    crate::auth::access::users(pool, &input.assignee_ids).await?;
    let mut tx = pool.begin().await?;
    if !dao::lock_application(&mut tx, input.application_id).await? {
        return Err(APP_MISSING);
    }
    let mut ids = Vec::new();
    for assignee in &input.assignee_ids {
        ids.push(dao::assign_task(&mut tx, actor, input.application_id, *assignee).await?);
    }
    if input.save_to_job {
        sqlx::query("UPDATE jobs SET resume_evaluator_ids=resume_evaluator_ids || ARRAY(SELECT x FROM unnest($2::uuid[]) x WHERE NOT x=ANY(resume_evaluator_ids)),updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)")
            .bind(input.application_id).bind(&input.assignee_ids).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(ids)
}
pub async fn complete_task(
    pool: &PgPool,
    actor: Uuid,
    id: Uuid,
    input: ActivityInput,
) -> Result<Activity, ApiError> {
    if input.arrangement_id.is_some() {
        return Err(ApiError::Invalid(
            "An evaluation cannot reference an interview.".into(),
        ));
    }
    let mut tx = pool.begin().await?;
    let app = dao::lock_task(&mut tx, actor, id)
        .await?
        .ok_or(ApiError::Conflict(
            "Task is no longer pending or belongs to another evaluator.",
        ))?;
    let activity = dao::insert(&mut tx, app, input).await?;
    dao::finish_task(&mut tx, id, activity.id).await?;
    tx.commit().await?;
    Ok(activity)
}

pub fn evaluation_reasons() -> anyhow::Result<Vec<String>> {
    let bytes = if let Ok(path) = std::env::var("ATS_EVALUATION_REASONS_FILE") {
        std::fs::read(path)?
    } else {
        include_bytes!("../../config/evaluation-reasons.json").to_vec()
    };
    let mut reasons: Vec<String> = serde_json::from_slice(&bytes)?;
    for reason in &mut reasons {
        *reason = reason.trim().to_owned();
        anyhow::ensure!(
            !reason.is_empty() && reason.chars().count() <= 120,
            "Invalid evaluation reason configuration"
        );
    }
    let mut seen = std::collections::HashSet::new();
    reasons.retain(|reason| seen.insert(reason.clone()));
    Ok(reasons)
}

pub async fn pending_evaluations(
    pool: &PgPool,
    app_id: Uuid,
) -> Result<Vec<super::model::PendingEvaluation>, ApiError> {
    if !dao::application_exists(pool, app_id).await? {
        return Err(APP_MISSING);
    }
    Ok(dao::pending_evaluations(pool, app_id).await?)
}

pub async fn manage_evaluation(
    pool: &PgPool,
    actor: Uuid,
    id: Uuid,
    expected_assignee: Uuid,
    new_assignee: Option<Uuid>,
    save_to_job: bool,
) -> Result<(), ApiError> {
    let mut tx = pool.begin().await?;
    let task = dao::lock_managed_evaluation(&mut tx, id)
        .await?
        .ok_or(ApiError::Conflict(
            "This evaluation has already been completed or withdrawn. Refresh the application.",
        ))?;
    if task.assigned_by != actor {
        return Err(ApiError::Conflict(
            "Only the person who arranged this evaluation can change or withdraw it.",
        ));
    }
    if task.assignee_id != expected_assignee {
        return Err(ApiError::Conflict(
            "The evaluator has changed. Refresh the application before editing this arrangement.",
        ));
    }
    if let Some(assignee) = new_assignee {
        if !dao::evaluators(pool)
            .await?
            .iter()
            .any(|user| user.id == assignee)
        {
            return Err(ApiError::Invalid("Evaluator not found.".into()));
        }
        if let Err(error) = dao::change_evaluator(&mut tx, id, assignee).await {
            if error
                .as_database_error()
                .is_some_and(|error| error.code().as_deref() == Some("23505"))
            {
                return Err(ApiError::Conflict(
                    "This person already has a pending evaluation for this application.",
                ));
            }
            return Err(error.into());
        }
    } else {
        dao::withdraw_evaluation(&mut tx, id).await?;
    }
    if save_to_job && let Some(assignee) = new_assignee {
        sqlx::query("UPDATE jobs SET resume_evaluator_ids=CASE WHEN $2=ANY(resume_evaluator_ids) THEN resume_evaluator_ids ELSE array_append(resume_evaluator_ids,$2) END,updated_at=now() WHERE id=(SELECT a.job_id FROM applications a JOIN evaluation_tasks t ON t.application_id=a.id WHERE t.id=$1)")
            .bind(id).bind(assignee).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod evaluation_tests {
    use super::*;

    fn evaluation(outcome: &str, reasons: serde_json::Value) -> ActivityInput {
        serde_json::from_value(serde_json::json!({
            "kind": "resume_evaluation", "title": "Resume evaluation", "notes": "",
            "reviewer": "Test evaluator", "outcome": outcome, "reasons": reasons
        }))
        .expect("valid input shape")
    }

    #[test]
    fn interview_schedule_validates_duration_and_preserves_legacy_shape() {
        let legacy = serde_json::json!({"kind":"interview_arrangement", "title":"Interview", "interviewer":"QA", "scheduledAt":1000, "location":"", "status":"scheduled"});
        let mut input: ActivityInput = serde_json::from_value(legacy.clone()).unwrap();
        assert!(validate(&mut input).is_ok());
        for extra in [
            serde_json::json!({"endsAt":1000}),
            serde_json::json!({"endsAt":999}),
            serde_json::json!({"mode":"unsupported"}),
            serde_json::json!({"minutes":"x".repeat(12001)}),
        ] {
            let mut value = legacy.clone();
            value
                .as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            let mut input: ActivityInput = serde_json::from_value(value).unwrap();
            assert!(validate(&mut input).is_err());
        }
        let mut value = legacy;
        value["endsAt"] = serde_json::json!(3601000);
        let mut input: ActivityInput = serde_json::from_value(value).unwrap();
        assert!(validate(&mut input).is_ok());
    }

    #[test]
    fn rejects_ambiguous_resume_decisions() {
        for outcome in ["mixed", "strong_yes"] {
            assert!(validate(&mut evaluation(outcome, serde_json::json!([]))).is_err());
        }
        for outcome in ["yes", "no"] {
            assert!(validate(&mut evaluation(outcome, serde_json::json!([]))).is_ok());
        }
    }

    #[test]
    fn accepts_and_normalizes_ad_hoc_reasons() {
        let mut input = evaluation(
            "yes",
            serde_json::json!([" Custom reason ", "Custom reason"]),
        );
        validate(&mut input).expect("custom labels are allowed");
        let ActivityDetails::ResumeEvaluation { reasons, .. } = input.details else {
            panic!("expected evaluation")
        };
        assert_eq!(reasons, vec!["Custom reason"]);
    }

    #[test]
    fn rejects_invalid_reasons() {
        for reasons in [
            serde_json::json!([" "]),
            serde_json::json!(["x".repeat(121)]),
            serde_json::json!(vec!["reason"; 31]),
        ] {
            assert!(validate(&mut evaluation("no", reasons)).is_err());
        }
    }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Office {
    name: String,
    address: String,
    floors: Vec<Floor>,
}
#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Floor {
    name: String,
    rooms: Vec<String>,
}
pub fn offices() -> anyhow::Result<Vec<Office>> {
    let bytes = if let Ok(path) = std::env::var("ATS_OFFICES_FILE") {
        std::fs::read(path)?
    } else {
        include_bytes!("../../config/offices.json").to_vec()
    };
    let mut offices: Vec<Office> = serde_json::from_slice(&bytes)?;
    validate_offices(&mut offices).map_err(|error| anyhow::anyhow!("{error:?}"))?;
    Ok(offices)
}
pub fn validate_offices(offices: &mut [Office]) -> Result<(), crate::http::ApiError> {
    use crate::http::ApiError;
    let invalid = || {
        ApiError::Invalid(
            "Use unique building, floor and meeting room names; building address is required."
                .into(),
        )
    };
    if offices.len() > 100 {
        return Err(invalid());
    }
    let mut names = std::collections::HashSet::new();
    for office in offices {
        office.name = office.name.trim().to_owned();
        office.address = office.address.trim().to_owned();
        if office.name.is_empty()
            || office.name.len() > 180
            || office.address.is_empty()
            || office.address.len() > 500
            || !names.insert(office.name.clone())
            || office.floors.len() > 100
        {
            return Err(invalid());
        }
        let mut floors = std::collections::HashSet::new();
        for floor in &mut office.floors {
            floor.name = floor.name.trim().to_owned();
            if floor.name.is_empty()
                || floor.name.len() > 180
                || !floors.insert(floor.name.clone())
                || floor.rooms.len() > 200
            {
                return Err(invalid());
            }
            let mut rooms = std::collections::HashSet::new();
            for room in &mut floor.rooms {
                *room = room.trim().to_owned();
                if room.is_empty() || room.len() > 180 || !rooms.insert(room.clone()) {
                    return Err(invalid());
                }
            }
        }
    }
    Ok(())
}
pub async fn initialize_offices(pool: &sqlx::PgPool) -> anyhow::Result<()> {
    // Existing installations keep their configured file as the initial value only.
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM workspace_settings WHERE key='offices')")
            .fetch_one(pool)
            .await?;
    if !exists {
        sqlx::query("INSERT INTO workspace_settings(key,value) VALUES ('offices',$1) ON CONFLICT DO NOTHING")
            .bind(serde_json::to_value(offices()?)?).execute(pool).await?;
    }
    Ok(())
}
