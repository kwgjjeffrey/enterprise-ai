use super::{dao, model::*, service};
use crate::{auth::UserId, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    routing::{get, post, put},
};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/", get(index).post(create))
        .route("/{id}", get(read))
        .route("/{id}/changes", post(change))
        .route("/{id}/access", put(share))
        .route("/{id}/field-search", get(field_search))
        .layer(DefaultBodyLimit::max(5 * 1024 * 1024))
        .with_state(pool)
}
async fn index(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Query(input): Query<Search>,
) -> Result<Json<Value>, ApiError> {
    dao::search(&pool, actor, input).await.map(Json)
}
async fn create(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<Create>,
) -> Result<Json<Receipt>, ApiError> {
    service::create(&pool, actor, input).await.map(Json)
}
async fn read(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    service::read(&pool, actor, id).await.map(Json)
}
async fn change(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Change>,
) -> Result<Json<Receipt>, ApiError> {
    service::mutate(&pool, actor, id, service::Edit::Content(input))
        .await
        .map(Json)
}
async fn share(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Access>,
) -> Result<Json<Receipt>, ApiError> {
    service::mutate(&pool, actor, id, service::Edit::Sharing(input))
        .await
        .map(Json)
}
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Lookup {
    field_id: String,
    query: String,
}
async fn field_search(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Query(input): Query<Lookup>,
) -> Result<Json<Value>, ApiError> {
    service::lookup(&pool, actor, id, &input.field_id, &input.query)
        .await
        .map(Json)
}
