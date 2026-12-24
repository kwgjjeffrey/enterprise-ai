use super::{model::*, service};
use crate::{assets::Assets, auth::UserId, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    routing::get,
};

pub fn routes(assets: Assets) -> Router {
    Router::new()
        .route("/", get(list))
        .route("/{id}", get(profile).put(save))
        .with_state(assets)
}

fn can_edit(assets: &Assets, actor: UserId) -> bool {
    assets
        .embedded
        .as_ref()
        .is_some_and(|s| s.access_admin(&assets.application_origin(), actor.as_str()))
}

async fn list(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
) -> Result<Json<Directory>, ApiError> {
    Ok(Json(
        service::read(&assets.pool, can_edit(&assets, actor)).await?,
    ))
}

async fn profile(
    State(assets): State<Assets>,
    Path(id): Path<UserId>,
) -> Result<Json<Detail>, ApiError> {
    Ok(Json(service::detail(
        service::read(&assets.pool, false).await?,
        id,
    )?))
}

async fn save(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<UserId>,
    Json(input): Json<Edit>,
) -> Result<Json<Detail>, ApiError> {
    if !can_edit(&assets, actor) {
        return Err(ApiError::Forbidden(
            "Only a workspace administrator can edit the directory.",
        ));
    }
    Ok(Json(service::save(&assets.pool, actor, id, input).await?))
}
