use super::model::{EvaluationBatch as Assignment, EvaluationTask as Task, Evaluator};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    routing::get,
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> anyhow::Result<Router> {
    let reasons = super::service::evaluation_reasons()?;
    Ok(Router::new()
        .route("/evaluation-tasks", get(list).post(assign))
        .route("/interview-tasks", get(interview_tasks))
        .route("/applications/{id}/job-people", get(job_people))
        .route(
            "/evaluation-tasks/{id}/complete",
            axum::routing::post(complete),
        )
        .route(
            "/applications/{id}/pending-evaluations",
            get(pending_evaluations),
        )
        .route(
            "/evaluation-tasks/{id}",
            axum::routing::patch(change_evaluator),
        )
        .route(
            "/evaluation-tasks/{id}/withdraw",
            axum::routing::post(withdraw),
        )
        .route("/config/offices", get(read_offices).put(save_offices))
        .route("/evaluators", get(evaluators))
        .route(
            "/evaluation-reasons",
            get(move || {
                let reasons = reasons.clone();
                async move { Json(reasons) }
            }),
        )
        .with_state(pool))
}
async fn list(
    State(pool): State<PgPool>,
    actor: Option<Extension<Uuid>>,
) -> Result<Json<Vec<Task>>, ApiError> {
    let Some(Extension(actor)) = actor else {
        return Ok(Json(vec![]));
    };
    Ok(Json(super::dao::tasks(&pool, actor).await?))
}
async fn evaluators(State(pool): State<PgPool>) -> Result<Json<Vec<Evaluator>>, ApiError> {
    Ok(Json(super::dao::evaluators(&pool).await?))
}
async fn assign(
    State(pool): State<PgPool>,
    actor: Option<Extension<Uuid>>,
    Json(input): Json<Assignment>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let actor = actor
        .ok_or(ApiError::Invalid("Sign in to assign an evaluation.".into()))?
        .0;
    let legacy = input.assignee_id.is_some() && input.assignee_ids.is_empty();
    let ids = super::service::assign_tasks(&pool, actor, input).await?;
    Ok(Json(if legacy {
        serde_json::json!(ids[0])
    } else {
        serde_json::json!({"id":ids[0],"ids":ids})
    }))
}
async fn complete(
    State(pool): State<PgPool>,
    Extension(actor): Extension<Uuid>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::ActivityInput>,
) -> Result<Json<super::model::Activity>, ApiError> {
    let mut input = input;
    super::api::identify(&pool, Some(Extension(actor)), &mut input).await?;
    super::service::validate(&mut input)?;
    if !matches!(
        input.details,
        super::model::ActivityDetails::ResumeEvaluation { .. }
    ) {
        return Err(ApiError::Invalid("Expected a resume evaluation.".into()));
    }
    Ok(Json(
        super::service::complete_task(&pool, actor, id, input).await?,
    ))
}

async fn pending_evaluations(
    State(pool): State<PgPool>,
    Path(app_id): Path<Uuid>,
) -> Result<Json<Vec<super::model::PendingEvaluation>>, ApiError> {
    Ok(Json(
        super::service::pending_evaluations(&pool, app_id).await?,
    ))
}

async fn change_evaluator(
    State(pool): State<PgPool>,
    Extension(actor): Extension<Uuid>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::EvaluationTaskChange>,
) -> Result<Json<serde_json::Value>, ApiError> {
    super::service::manage_evaluation(
        &pool,
        actor,
        id,
        input.expected_assignee_id,
        Some(input.assignee_id),
        input.save_to_job,
    )
    .await?;
    Ok(Json(serde_json::json!({"updated":true})))
}
async fn withdraw(
    State(pool): State<PgPool>,
    Extension(actor): Extension<Uuid>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::EvaluationTaskWithdrawal>,
) -> Result<Json<serde_json::Value>, ApiError> {
    super::service::manage_evaluation(&pool, actor, id, input.expected_assignee_id, None, false)
        .await?;
    Ok(Json(serde_json::json!({"withdrawn":true})))
}

async fn read_offices(State(pool): State<PgPool>) -> Result<Json<serde_json::Value>, ApiError> {
    Ok(Json(
        sqlx::query_scalar("SELECT value FROM workspace_settings WHERE key = 'offices'")
            .fetch_one(&pool)
            .await?,
    ))
}
#[derive(serde::Deserialize)]
struct OfficeUpdate {
    offices: Vec<super::service::Office>,
    expected: serde_json::Value,
}
async fn save_offices(
    State(pool): State<PgPool>,
    Json(mut input): Json<OfficeUpdate>,
) -> Result<Json<serde_json::Value>, ApiError> {
    super::service::validate_offices(&mut input.offices)?;
    let value = serde_json::to_value(input.offices)
        .map_err(|_| ApiError::Invalid("Invalid offices.".into()))?;
    let changed = sqlx::query("UPDATE workspace_settings SET value = $1, updated_at = now() WHERE key = 'offices' AND value = $2")
        .bind(&value).bind(input.expected).execute(&pool).await?.rows_affected();
    if changed == 0 {
        return Err(ApiError::Invalid(
            "Office configuration changed. Reload before saving.".into(),
        ));
    }
    Ok(Json(value))
}

async fn interview_tasks(
    State(pool): State<PgPool>,
    actor: Option<Extension<Uuid>>,
) -> Result<Json<Vec<super::model::InterviewTask>>, ApiError> {
    let Some(Extension(actor)) = actor else {
        return Ok(Json(vec![]));
    };
    Ok(Json(super::dao::interview_tasks(&pool, actor).await?))
}

async fn job_people(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let value=sqlx::query_scalar("SELECT jsonb_build_object('jobId',j.id,'resumeEvaluatorIds',j.resume_evaluator_ids,'interviewerIds',j.interviewer_ids) FROM jobs j JOIN applications a ON a.job_id=j.id WHERE a.id=$1")
        .bind(id).fetch_optional(&pool).await?.ok_or(ApiError::NotFound("Application not found."))?;
    Ok(Json(value))
}
