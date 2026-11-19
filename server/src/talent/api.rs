use super::{
    model::{ListQuery, TalentDetail, TalentFacets, TalentPage},
    service::{TalentError, TalentService},
};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

pub fn routes(pool: PgPool) -> anyhow::Result<Router> {
    Ok(Router::new()
        .route("/", get(list).post(create))
        .route("/facets", get(facets))
        .route("/{id}", get(detail).put(update))
        .with_state(TalentService::new(pool))
        .merge(super::resume_parser::routes()?))
}

async fn list(
    State(service): State<TalentService>,
    Query(query): Query<ListQuery>,
) -> Result<Json<TalentPage>, TalentError> {
    Ok(Json(service.list(query).await?))
}

async fn detail(
    State(service): State<TalentService>,
    Path(id): Path<Uuid>,
) -> Result<Json<TalentDetail>, TalentError> {
    Ok(Json(service.get(id).await?))
}

async fn facets(State(service): State<TalentService>) -> Result<Json<TalentFacets>, TalentError> {
    Ok(Json(service.facets().await?))
}

impl IntoResponse for TalentError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::NotFound => (StatusCode::NOT_FOUND, "Talent profile not found."),
            Self::InvalidQuery => (
                StatusCode::BAD_REQUEST,
                "Check the search and filter values.",
            ),
            Self::Database(error) => {
                eprintln!("Talent database request failed: {error}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "Unable to load talent data.",
                )
            }
        };
        (status, Json(json!({ "message": message }))).into_response()
    }
}

async fn create(
    State(service): State<TalentService>,
    Json(input): Json<super::model::TalentInput>,
) -> Result<(StatusCode, Json<TalentDetail>), crate::http::ApiError> {
    Ok((StatusCode::CREATED, Json(service.save(None, input).await?)))
}
async fn update(
    State(service): State<TalentService>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::model::TalentInput>,
) -> Result<Json<TalentDetail>, crate::http::ApiError> {
    Ok(Json(service.save(Some(id), input).await?))
}
