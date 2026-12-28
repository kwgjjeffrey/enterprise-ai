use super::{model::*, service};
use crate::{auth::UserId, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post},
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/events", get(list).post(create))
        .route("/events/{id}", get(detail).put(update).delete(cancel))
        .route("/events/{id}/respond", post(reply))
        .route("/events/{id}/skip", post(skip))
        .route("/availability", post(availability))
        .route("/free-slots", post(free_slots))
        .with_state(pool)
}

async fn free_slots(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    headers: axum::http::HeaderMap,
    Json(input): Json<FreeSlotsQuery>,
) -> Result<Json<FreeSlots>, ApiError> {
    super::availability::free_slots(&pool, actor, &headers, input)
        .await
        .map(Json)
}

async fn list(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Query(range): Query<Range>,
) -> Result<Json<EventList>, ApiError> {
    service::list(&pool, actor, range).await.map(Json)
}

async fn detail(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
) -> Result<Json<Event>, ApiError> {
    service::detail(&pool, actor, id).await.map(Json)
}

async fn create(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<Input>,
) -> Result<(StatusCode, Json<Event>), ApiError> {
    let event = service::save(&pool, actor, None, input).await?;
    Ok((StatusCode::CREATED, Json(event)))
}

async fn update(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Input>,
) -> Result<Json<Event>, ApiError> {
    service::save(&pool, actor, Some(id), input).await.map(Json)
}

async fn cancel(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Cancel>,
) -> Result<Json<serde_json::Value>, ApiError> {
    service::cancel(&pool, actor, id, input).await?;
    Ok(Json(serde_json::json!({"id":id})))
}

async fn reply(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Reply>,
) -> Result<Json<Event>, ApiError> {
    service::reply(&pool, actor, id, input).await.map(Json)
}

async fn skip(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Skip>,
) -> Result<Json<Event>, ApiError> {
    service::skip(&pool, actor, id, input).await.map(Json)
}

async fn availability(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<AvailabilityQuery>,
) -> Result<Json<Availability>, ApiError> {
    service::availability(&pool, actor, input).await.map(Json)
}
