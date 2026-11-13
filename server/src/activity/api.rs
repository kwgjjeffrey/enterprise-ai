use super::{
    model::{Activity, ActivityInput},
    service,
};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    routing::{get, put},
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/{id}/activities", get(list).post(create))
        .route("/{id}/activities/{activity_id}", put(update))
        .route("/{id}/activities/{activity_id}/minutes", put(save_minutes))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    Path(app_id): Path<Uuid>,
) -> Result<Json<Vec<Activity>>, ApiError> {
    Ok(Json(service::list(&pool, app_id).await?))
}

async fn create(
    State(pool): State<PgPool>,
    Path(app_id): Path<Uuid>,
    actor: Option<Extension<Uuid>>,
    Json(mut input): Json<ActivityInput>,
) -> Result<(StatusCode, Json<Activity>), ApiError> {
    identify(&pool, actor, &mut input).await?;
    Ok((
        StatusCode::CREATED,
        Json(service::create(&pool, app_id, input).await?),
    ))
}

async fn update(
    State(pool): State<PgPool>,
    Path((app_id, id)): Path<(Uuid, Uuid)>,
    actor: Option<Extension<Uuid>>,
    Json(mut input): Json<ActivityInput>,
) -> Result<Json<Activity>, ApiError> {
    identify(&pool, actor, &mut input).await?;
    Ok(Json(service::update(&pool, app_id, id, input).await?))
}

pub(super) async fn identify(
    pool: &PgPool,
    actor: Option<Extension<Uuid>>,
    input: &mut ActivityInput,
) -> Result<(), ApiError> {
    if let super::model::ActivityDetails::ResumeEvaluation {
        reviewer,
        reviewer_id,
        ..
    } = &mut input.details
    {
        let id = actor
            .ok_or(ApiError::Invalid("Sign in to record an evaluation.".into()))?
            .0;
        *reviewer = super::dao::reviewer_name(pool, id).await?;
        *reviewer_id = Some(id);
    }
    Ok(())
}

#[derive(serde::Deserialize)]
struct MinutesInput {
    minutes: String,
}
async fn save_minutes(
    State(pool): State<PgPool>,
    Path((app_id, id)): Path<(Uuid, Uuid)>,
    Json(mut input): Json<MinutesInput>,
) -> Result<Json<serde_json::Value>, ApiError> {
    crate::http::text(&mut input.minutes, "Interview minutes", 12000, false)?;
    if !super::dao::save_minutes(&pool, app_id, id, &input.minutes).await? {
        return Err(ApiError::NotFound("Interview arrangement not found."));
    }
    Ok(Json(serde_json::json!({"id": id})))
}
