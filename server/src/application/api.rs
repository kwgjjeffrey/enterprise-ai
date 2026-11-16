use super::{
    model::{
        Application, ApplicationInput, ApplicationQuery, ApplicationSummary, CreatedApplication,
        StageInput,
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
        .route("/{id}", get(detail))
        .route("/{id}/stage", patch(stage))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    actor: Option<Extension<Uuid>>,
    Query(mut query): Query<ApplicationQuery>,
) -> Result<Json<Vec<ApplicationSummary>>, ApiError> {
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
    actor: Option<Extension<Uuid>>,
    Json(input): Json<ApplicationInput>,
) -> Result<(StatusCode, Json<CreatedApplication>), ApiError> {
    if let Some(Extension(actor)) = actor {
        crate::auth::access::job(&pool, actor, input.job_id).await?;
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
