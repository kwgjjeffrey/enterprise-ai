use super::{Auth, api, oidc, store};
use axum::{
    Json,
    extract::{Request, State},
    http::{HeaderMap, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
};
use serde::Deserialize;

const COOKIE: &str = "__Host-ats-trace-preview";
const HEADER: &str = "x-ats-trace-preview";

fn same_origin_fetch(headers: &HeaderMap) -> bool {
    headers.get("sec-fetch-site").and_then(|v| v.to_str().ok()) == Some("same-origin")
}

pub(super) async fn ticket(State(auth): State<Option<Auth>>, headers: HeaderMap) -> Response {
    let Some(auth) = auth.filter(|auth| auth.0.secure && api::same_origin(auth, &headers)) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    let Some(session) = api::cookie(&headers, auth.session_cookie()).filter(|v| v.len() == 43)
    else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    if !matches!(api::current_user(&auth, &headers).await, Ok(Some(_))) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    match super::agent::preview_ticket(&auth, oidc::hash(session)) {
        Ok(ticket) => (
            [(header::CACHE_CONTROL, "no-store")],
            Json(serde_json::json!({"ticket":ticket})),
        )
            .into_response(),
        Err(_) => StatusCode::SERVICE_UNAVAILABLE.into_response(),
    }
}

#[derive(Deserialize)]
pub(super) struct Redemption {
    ticket: String,
}

pub(super) async fn redeem(
    State(auth): State<Option<Auth>>,
    headers: HeaderMap,
    Json(input): Json<Redemption>,
) -> Response {
    let Some(auth) = auth.filter(|auth| auth.0.secure && api::same_origin(auth, &headers)) else {
        return StatusCode::FORBIDDEN.into_response();
    };
    if !same_origin_fetch(&headers)
        || input.ticket.len() > 2048
        || super::agent::preview_session_hash(&auth, &input.ticket).is_none()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let cookie = format!(
        "{COOKIE}={}; Path=/; Max-Age=900; Secure; HttpOnly; SameSite=None; Partitioned",
        input.ticket
    );
    (
        StatusCode::NO_CONTENT,
        [
            (header::SET_COOKIE, cookie),
            (header::CACHE_CONTROL, "no-store".into()),
        ],
    )
        .into_response()
}

pub(super) async fn user(auth: &Auth, headers: &HeaderMap) -> sqlx::Result<Option<store::User>> {
    if !auth.0.secure || !headers.contains_key(HEADER) || !same_origin_fetch(headers) {
        return Ok(None);
    }
    let Some(hash) = api::cookie(headers, COOKIE)
        .and_then(|ticket| super::agent::preview_session_hash(auth, ticket))
    else {
        return Ok(None);
    };
    store::session(&auth.0.pool, &hash).await
}

pub async fn scope(mut request: Request, next: Next) -> Response {
    if request.headers().contains_key(HEADER)
        && !matches!(*request.method(), Method::GET | Method::HEAD)
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let path = request.uri().path();
    // Trace preview sessions can only read workspace data.
    let read = request.method() == Method::GET
        && (path == "/api/auth/session"
            || [
                "talent",
                "jobs",
                "applications",
                "leads",
                "tasks",
                "config",
                "evaluators",
                "evaluation-reasons",
                "semantics",
                "user-tables",
                "interviews",
                "channel-sources",
            ]
            .iter()
            .any(|part| {
                path.strip_prefix("/api/").is_some_and(|api| {
                    api == *part
                        || api
                            .strip_prefix(part)
                            .is_some_and(|tail| tail.starts_with('/'))
                })
            }));
    if !read {
        request.headers_mut().remove(HEADER);
    }
    next.run(request).await
}
