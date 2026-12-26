use super::{model::*, service};
use crate::{auth::UserId, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    routing::{get, post, put},
};
use serde_json::Value;
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/", get(library).post(create))
        .route("/{id}", get(read).put(edit))
        .route("/{id}/updates", post(merge))
        .route("/{id}/members", put(share))
        .route("/{id}/versions", get(versions))
        .route("/{id}/comments", get(comments).post(add_comment))
        .route("/{id}/comments/{comment}", put(resolve))
        .route("/{id}/presence", put(presence))
        .with_state(pool)
}

async fn library(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Query(query): Query<LibraryQuery>,
) -> Result<Json<Value>, ApiError> {
    service::library(&pool, actor, query).await.map(Json)
}

async fn create(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<Create>,
) -> Result<Json<Value>, ApiError> {
    service::create(&pool, actor, input).await.map(Json)
}

// Only the in-process, authenticated HTML navigation can set this extension.
// Normal API requests keep the existing text / editing stream response shape.
#[derive(Clone, Copy)]
pub(crate) struct OpeningPreview;

async fn read(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Query(mut query): Query<ReadQuery>,
    preview: Option<Extension<OpeningPreview>>,
) -> Result<Json<Document>, ApiError> {
    query.opening_preview = preview.is_some();
    service::read(&pool, id, actor, query).await.map(Json)
}

async fn merge(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Merge>,
) -> Result<Json<Document>, ApiError> {
    service::merge(&pool, id, actor, input).await.map(Json)
}

async fn edit(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Edit>,
) -> Result<Json<Value>, ApiError> {
    service::edit(&pool, id, actor, input).await.map(Json)
}

async fn share(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Share>,
) -> Result<Json<Value>, ApiError> {
    service::share(&pool, id, actor, input).await.map(Json)
}

async fn versions(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Query(query): Query<HistoryQuery>,
) -> Result<Json<Value>, ApiError> {
    service::versions(&pool, id, actor, query).await.map(Json)
}

async fn comments(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    service::comments(&pool, id, actor).await.map(Json)
}

async fn add_comment(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Comment>,
) -> Result<Json<Value>, ApiError> {
    service::add_comment(&pool, id, actor, input)
        .await
        .map(Json)
}

async fn resolve(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path((id, comment)): Path<(Uuid, Uuid)>,
    Json(input): Json<Resolve>,
) -> Result<Json<Value>, ApiError> {
    service::resolve(&pool, id, actor, comment, input)
        .await
        .map(Json)
}

async fn presence(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Presence>,
) -> Result<Json<Value>, ApiError> {
    service::presence(&pool, id, actor, input).await.map(Json)
}
