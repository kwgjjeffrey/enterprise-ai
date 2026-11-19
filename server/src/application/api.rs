use super::{
    model::{
        Application, ApplicationInput, ApplicationListItem, ApplicationQuery, CreatedApplication,
        JobPipeline, StageInput, StatusInput,
    },
    service,
};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, patch},
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/", get(list).post(create))
        .route("/pipeline", get(pipeline))
        .route("/{id}", get(detail))
        .route("/{id}/status", patch(status))
        .route("/{id}/stage", patch(stage))
        .route("/{id}/channel-source", patch(channel_source))
        .route("/{id}/activity-counts", get(activity_counts))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
    Query(mut query): Query<ApplicationQuery>,
) -> Result<Json<Vec<ApplicationListItem>>, ApiError> {
    query.actor_id = actor.map(|a| a.0);
    Ok(Json(service::list(&pool, query).await?))
}

async fn detail(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<Application>, ApiError> {
    Ok(Json(service::get(&pool, id).await?))
}

async fn create(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<ApplicationInput>,
) -> Result<(StatusCode, Json<CreatedApplication>), ApiError> {
    if let Some(Extension(actor)) = actor {
        crate::auth::access::job(&pool, actor, input.job_id).await?;
        if let Some(id) = input.source_application_id {
            crate::auth::access::application(&pool, actor, id).await?;
        }
    }
    Ok((
        StatusCode::CREATED,
        Json(service::create(&pool, input).await?),
    ))
}

async fn stage(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<StageInput>,
) -> Result<Json<Application>, ApiError> {
    Ok(Json(service::change_stage(&pool, id, input).await?))
}

async fn pipeline(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
    Query(mut query): Query<ApplicationQuery>,
) -> Result<Json<Vec<JobPipeline>>, ApiError> {
    query.actor_id = actor.map(|a| a.0);
    Ok(Json(service::pipeline(&pool, query).await?))
}
async fn status(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<StatusInput>,
) -> Result<Json<Application>, ApiError> {
    Ok(Json(service::change_status(&pool, id, input).await?))
}

async fn channel_source(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::ChannelSourceInput>,
) -> Result<Json<Application>, ApiError> {
    Ok(Json(
        service::change_channel_source(&pool, id, input).await?,
    ))
}

async fn activity_counts(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<super::model::ActivityCounts>, ApiError> {
    Ok(Json(service::activity_counts(&pool, id).await?))
}
