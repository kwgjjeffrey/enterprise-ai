use super::{
    dao,
    model::Role,
    service::{Error, Video},
    signal,
};
use axum::{
    Json, Router,
    extract::{Path, State, ws::WebSocketUpgrade},
    http::{HeaderMap, StatusCode, header},
    response::{IntoResponse, Response},
    routing::post,
};
use serde::Deserialize;
use uuid::Uuid;

pub fn protected(video: Video) -> Router {
    Router::new()
        .route(
            "/applications/{id}/activities/{activity_id}/video",
            post(launch),
        )
        .route("/interviews/{id}/host-session", post(host_session))
        .with_state(video)
}
pub fn public(video: Video) -> Router {
    Router::new()
        .route("/{id}/session", post(candidate_session))
        .route("/{id}/signal", axum::routing::get(connect))
        .layer(axum::middleware::map_response(
            |mut response: Response| async move {
                response.headers_mut().insert(
                    header::CACHE_CONTROL,
                    axum::http::HeaderValue::from_static("no-store"),
                );
                response
            },
        ))
        .with_state(video)
}
async fn launch(
    State(video): State<Video>,
    Path((app, activity)): Path<(Uuid, Uuid)>,
) -> Result<Json<serde_json::Value>, Error> {
    let id = dao::create(&video.0.pool, app, activity)
        .await?
        .ok_or(Error(
            StatusCode::NOT_FOUND,
            "Select a scheduled remote interview.",
        ))?;
    Ok(Json(
        serde_json::json!({"id":id,"url":format!("/recruitment/interviews/{id}")}),
    ))
}
async fn host_session(
    State(video): State<Video>,
    Path(id): Path<Uuid>,
) -> Result<Json<super::model::Session>, Error> {
    Ok(Json(
        video
            .session(video.active(id).await?, Role::Interviewer)
            .await?,
    ))
}
#[derive(Deserialize)]
struct Invite {
    token: String,
}
async fn candidate_session(
    State(video): State<Video>,
    Path(id): Path<Uuid>,
    Json(invite): Json<Invite>,
) -> Result<Json<super::model::Session>, Error> {
    let claims = video.verify(&invite.token, id, "invite")?;
    if claims.role != Role::Candidate {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "A candidate invitation is required.",
        ));
    }
    Ok(Json(
        video
            .session(video.active(id).await?, Role::Candidate)
            .await?,
    ))
}
async fn connect(
    State(video): State<Video>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, Error> {
    if headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) != Some(video.0.origin.as_str()) {
        return Err(Error(
            StatusCode::FORBIDDEN,
            "Open this interview on its original website.",
        ));
    }
    Ok(ws
        .max_message_size(65536)
        .max_frame_size(65536)
        .on_upgrade(move |socket| signal::serve(video, id, socket))
        .into_response())
}
