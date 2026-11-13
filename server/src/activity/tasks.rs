use super::model::{EvaluationAssignment as Assignment, EvaluationTask as Task, Evaluator};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    routing::get,
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> anyhow::Result<Router> {
    let offices = super::service::offices()?;
    let reasons = super::service::evaluation_reasons()?;
    Ok(Router::new()
        .route("/evaluation-tasks", get(list).post(assign))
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
        .route(
            "/config/offices",
            get(move || {
                let offices = offices.clone();
                async move { Json(offices) }
            }),
        )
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
) -> Result<Json<Uuid>, ApiError> {
    let actor = actor
        .ok_or(ApiError::Invalid("Sign in to assign an evaluation.".into()))?
        .0;
    Ok(Json(
        super::service::assign_task(&pool, actor, input).await?,
    ))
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
    super::service::manage_evaluation(&pool, actor, id, input.expected_assignee_id, None).await?;
    Ok(Json(serde_json::json!({"withdrawn":true})))
}
