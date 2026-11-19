use super::{
    model::{
        Conversion, ConversionInput, Lead, LeadInput, LeadNote, LeadQuery, LeadSummary, NoteInput,
        TalentNote,
    },
    service,
};
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    routing::{get, post, put},
};
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> Router {
    Router::new()
        .route("/", get(list).post(create))
        .route("/{id}", get(detail).put(update).patch(update_cell))
        .route("/{id}/notes", post(add_note))
        .route("/{id}/notes/{note_id}", put(update_note))
        .route("/{id}/convert", post(convert))
        .with_state(pool)
}

pub fn talent_note_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/{id}/notes", get(talent_notes).post(add_talent_note))
        .with_state(pool)
}

async fn list(
    State(pool): State<PgPool>,
    Query(query): Query<LeadQuery>,
) -> Result<Json<Vec<LeadSummary>>, ApiError> {
    Ok(Json(service::list(&pool, query).await?))
}

async fn detail(State(pool): State<PgPool>, Path(id): Path<Uuid>) -> Result<Json<Lead>, ApiError> {
    Ok(Json(service::get(&pool, id).await?))
}

async fn create(
    State(pool): State<PgPool>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(mut input): Json<LeadInput>,
) -> Result<(StatusCode, Json<Lead>), ApiError> {
    input.owner_id = input.owner_id.or(actor.map(|a| a.0));
    Ok((
        StatusCode::CREATED,
        Json(service::save(&pool, None, input).await?),
    ))
}

async fn update(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<LeadInput>,
) -> Result<Json<Lead>, ApiError> {
    Ok(Json(service::save(&pool, Some(id), input).await?))
}

async fn add_note(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<NoteInput>,
) -> Result<(StatusCode, Json<LeadNote>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(service::save_note(&pool, id, None, input, actor.map(|a| a.0)).await?),
    ))
}

async fn update_note(
    State(pool): State<PgPool>,
    Path((id, note_id)): Path<(Uuid, Uuid)>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<NoteInput>,
) -> Result<Json<LeadNote>, ApiError> {
    Ok(Json(
        service::save_note(&pool, id, Some(note_id), input, actor.map(|a| a.0)).await?,
    ))
}

async fn convert(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<ConversionInput>,
) -> Result<Json<Conversion>, ApiError> {
    Ok(Json(service::convert(&pool, id, input).await?))
}

async fn talent_notes(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
) -> Result<Json<Vec<TalentNote>>, ApiError> {
    Ok(Json(service::talent_notes(&pool, id).await?))
}

async fn add_talent_note(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    actor: Option<Extension<crate::auth::UserId>>,
    Json(input): Json<NoteInput>,
) -> Result<(StatusCode, Json<TalentNote>), ApiError> {
    Ok((
        StatusCode::CREATED,
        Json(service::add_talent_note(&pool, id, input, actor.map(|a| a.0)).await?),
    ))
}

async fn update_cell(
    State(pool): State<PgPool>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::LeadCellInput>,
) -> Result<Json<Lead>, ApiError> {
    Ok(Json(service::update_cell(&pool, id, input).await?))
}
