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
    actor: Option<Extension<crate::auth::UserId>>,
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
    actor: Option<Extension<crate::auth::UserId>>,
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
    Extension(actor): Extension<crate::auth::UserId>,
    Path(id): Path<Uuid>,
    Json(value): Json<serde_json::Value>,
) -> Result<Json<serde_json::Value>, ApiError> {
    if value.get("kind").is_some_and(|k| k != "resume_evaluation")
        || value.get("arrangementId").is_some_and(|v| !v.is_null())
    {
        return Err(ApiError::Invalid("Expected a resume evaluation.".into()));
    }
    let input =
        serde_json::from_value(value).map_err(|error| ApiError::Invalid(error.to_string()))?;
    Ok(Json(crate::activity::model::project(
        "resume_evaluation",
        super::service::complete_task(&pool, actor, id, input).await?,
    )?))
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
    Extension(actor): Extension<crate::auth::UserId>,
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
    Extension(actor): Extension<crate::auth::UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::EvaluationTaskWithdrawal>,
) -> Result<Json<serde_json::Value>, ApiError> {
    super::service::manage_evaluation(&pool, actor, id, input.expected_assignee_id, None, false)
        .await?;
    Ok(Json(serde_json::json!({"withdrawn":true})))
}
