use super::{
    model::*,
    service::{self, Mutation},
};
use crate::{auth::UserId, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, Path, Query, State},
    routing::{get, post, put},
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route(
            "/",
            get(list)
                .post(create)
                .layer(DefaultBodyLimit::max(20 * 1024 * 1024)),
        )
        .route("/{id}", get(read))
        .route("/{id}/range", get(range))
        .route(
            "/{id}/presence",
            put(presence).layer(DefaultBodyLimit::max(1024)),
        )
        .route(
            "/{id}/changes",
            post(changes).layer(DefaultBodyLimit::max(4 * 1024 * 1024)),
        )
        .route("/{id}/structure", post(structure))
        .route("/{id}/access", put(share))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Query(index): Query<Index>,
) -> Result<Json<Books>, ApiError> {
    service::list(&pool, actor, index).await.map(Json)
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
    Query(query): Query<Read>,
) -> Result<Json<Workbook>, ApiError> {
    service::read(&pool, actor, id, query).await.map(Json)
}
async fn range(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Query(query): Query<Range>,
) -> Result<Json<RangeResult>, ApiError> {
    service::range(&pool, actor, id, query).await.map(Json)
}
async fn presence(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Presence>,
) -> Result<Json<Participants>, ApiError> {
    service::presence(&pool, actor, id, input).await.map(Json)
}
async fn changes(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Changes>,
) -> Result<Json<Receipt>, ApiError> {
    service::mutate(&pool, actor, id, Mutation::Cells(input))
        .await
        .map(Json)
}
async fn structure(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Structure>,
) -> Result<Json<Receipt>, ApiError> {
    service::mutate(&pool, actor, id, Mutation::Structure(input))
        .await
        .map(Json)
}
async fn share(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Share>,
) -> Result<Json<Receipt>, ApiError> {
    service::mutate(&pool, actor, id, Mutation::Share(input))
        .await
        .map(Json)
}
