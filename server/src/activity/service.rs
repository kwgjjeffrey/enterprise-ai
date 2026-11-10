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
                    scheduled_at,
                    location,
                    status: ArrangementStatus::Scheduled,
                } = scheduled.details.0
                else {
                    return Err(ApiError::Conflict(
                        "Feedback can only be recorded for a scheduled interview.",
                    ));
                };
                if interviewer != &assigned {
                    return Err(ApiError::Conflict(
                        "The interviewer changed. Reload the arrangement before recording feedback.",
                    ));
                }
                dao::update(
                    &mut tx,
                    id,
                    ActivityInput {
                        title: scheduled.title,
                        notes: scheduled.notes,
                        arrangement_id: None,
                        details: ActivityDetails::InterviewArrangement {
                            interviewer: assigned,
                            scheduled_at,
                            location,
                            status: ArrangementStatus::Completed,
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
                        title: input.title.clone(),
                        notes: String::new(),
                        arrangement_id: None,
                        details: ActivityDetails::InterviewArrangement {
                            interviewer: interviewer.clone(),
                            scheduled_at: *occurred_at,
                            location: String::new(),
                            status: ArrangementStatus::Completed,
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
    validate(&mut input)?;
    let mut tx = pool.begin().await?;
    let previous = dao::lock(&mut tx, app_id, id)
        .await?
        .ok_or(ApiError::NotFound("Activity not found."))?;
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
    let activity = dao::update(&mut tx, id, input).await?;
    tx.commit().await?;
    Ok(activity)
}

fn validate(input: &mut ActivityInput) -> Result<(), ApiError> {
    text(&mut input.title, "Activity title", 180, true)?;
    text(&mut input.notes, "Notes", 12_000, false)?;
    match &mut input.details {
        ActivityDetails::ResumeEvaluation { reviewer, .. } => {
            text(reviewer, "Reviewer", 120, false)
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
            ..
        } => {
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
