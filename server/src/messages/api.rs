use super::{dao, model::*, service};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::{ApiError, text},
};
use axum::{
    Extension, Json, Router,
    extract::{DefaultBodyLimit, OriginalUri, Path, Query, Request, State},
    http::{HeaderMap, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

// Binary downloads and the browser-only send endpoint have no standalone
// HTTP action. Apply the history grant to both and the page grant to sends.
// The handlers still verify membership at the moment of each read/write.
async fn authorize_interaction(
    State(assets): State<Assets>,
    OriginalUri(uri): OriginalUri,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    let actor = *request
        .extensions()
        .get::<UserId>()
        .ok_or(ApiError::Unauthorized("Sign in to open Messages."))?;
    let access = request
        .extensions()
        .get::<AssetAccess>()
        .ok_or(ApiError::Forbidden("Missing access scope."))?;
    let id = uri
        .path()
        .trim_start_matches("/api/messages/")
        .split('/')
        .next()
        .unwrap_or("");
    let verified = Some((actor, access));
    if !assets
        .check_access(
            request.headers(),
            "GET",
            &format!("/api/messages/{id}"),
            verified,
        )
        .await?
        || (request.method() == axum::http::Method::POST
            && !assets
                .check_access(
                    request.headers(),
                    "PAGE",
                    &format!("/messages/{id}"),
                    verified,
                )
                .await?)
    {
        return Err(ApiError::Forbidden(
            "This conversation is not available to your account.",
        ));
    }
    Ok(next.run(request).await)
}

pub fn routes(assets: Assets) -> Router {
    let pool = assets.pool.clone();
    let interactive = Router::new()
        .route(
            "/{id}/send",
            post(send).layer(DefaultBodyLimit::max(15 * 1024 * 1024)),
        )
        .route("/{id}/items/{item}/file", get(file))
        .route_layer(middleware::from_fn_with_state(
            assets,
            authorize_interaction,
        ));
    Router::new()
        .merge(interactive)
        .route("/", get(inbox).post(create))
        .route("/search", get(search))
        .route("/unread", get(unread))
        .route("/{id}", get(window).put(update))
        .route("/{id}/read", post(read))
        .route("/{id}/preferences", put(preferences))
        .route("/{id}/items/{item}", put(edit))
        .route("/{id}/items/{item}/reaction", put(react))
        .with_state(pool)
}
type Reply = Result<Json<Value>, ApiError>;

fn viewer(account: UserId, headers: &HeaderMap) -> Result<Viewer, ApiError> {
    let test_contact = if let Some(header) = headers.get("x-message-test-contact") {
        if headers.contains_key(header::AUTHORIZATION) {
            return Err(ApiError::Forbidden(
                "Test contacts are only available in the browser.",
            ));
        }
        Some(
            header
                .to_str()
                .ok()
                .and_then(|text| text.parse().ok())
                .ok_or_else(|| ApiError::Invalid("Invalid test contact.".into()))?,
        )
    } else {
        None
    };
    Ok(Viewer {
        account,
        test_contact,
    })
}

async fn inbox(State(pool): State<PgPool>, Extension(actor): Extension<UserId>) -> Reply {
    let (rooms, test_contacts) =
        tokio::try_join!(dao::inbox(&pool, actor), dao::test_contacts(&pool))?;
    Ok(Json(json!({"rooms":rooms,"testContacts":test_contacts})))
}
async fn search(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Query(mut query): Query<Search>,
) -> Reply {
    text(&mut query.q, "Search", 160, true)?;
    Ok(Json(
        json!({"items":dao::search(&pool,actor,&query).await?}),
    ))
}
async fn create(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<Create>,
) -> Reply {
    service::create(&pool, actor, input).await.map(Json)
}
async fn update(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Update>,
) -> Reply {
    service::update(&pool, actor, id, input).await.map(Json)
}
async fn window(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Query(query): Query<Window>,
) -> Reply {
    service::window(&pool, viewer(actor, &headers)?, id, query)
        .await
        .map(Json)
}

async fn send(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    Json(input): Json<Send>,
) -> Reply {
    // Only the live browser page bridge knows the originating native thread.
    // The headless HTTP executor cannot silently post an unattributed reply.
    if headers.contains_key(header::AUTHORIZATION) {
        return Err(ApiError::Forbidden(
            "Send from the Messages page with the originating assistant session.",
        ));
    }
    service::send(&pool, viewer(actor, &headers)?, id, input)
        .await
        .map(Json)
}
async fn read(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(input): Json<Read>,
) -> Reply {
    service::read(&pool, viewer(actor, &headers)?, id, input)
        .await
        .map(Json)
}
async fn preferences(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path(id): Path<Uuid>,
    Json(input): Json<Preferences>,
) -> Reply {
    service::preferences(&pool, actor, id, input)
        .await
        .map(Json)
}
async fn edit(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    headers: HeaderMap,
    Path((room, id)): Path<(Uuid, Uuid)>,
    Json(input): Json<Edit>,
) -> Reply {
    service::edit(&pool, viewer(actor, &headers)?, room, id, input)
        .await
        .map(Json)
}
async fn react(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    headers: HeaderMap,
    Path((room, id)): Path<(Uuid, Uuid)>,
    Json(input): Json<Reaction>,
) -> Reply {
    service::react(&pool, viewer(actor, &headers)?, room, id, input)
        .await
        .map(Json)
}
async fn file(
    State(pool): State<PgPool>,
    Extension(actor): Extension<UserId>,
    Path((room, id)): Path<(Uuid, Uuid)>,
) -> Result<Response, ApiError> {
    let (name, data) = dao::attachment(&pool, actor, room, id)
        .await?
        .ok_or(ApiError::NotFound("File not found."))?;
    let encoded = url::form_urlencoded::byte_serialize(name.as_bytes())
        .collect::<String>()
        .replace('+', "%20");
    Ok((
        [
            (header::CONTENT_TYPE, "application/octet-stream".to_owned()),
            (
                header::CONTENT_DISPOSITION,
                format!("attachment; filename*=UTF-8''{encoded}"),
            ),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_owned()),
            (header::CONTENT_SECURITY_POLICY, "sandbox".to_owned()),
        ],
        data,
    )
        .into_response())
}

async fn unread(State(pool): State<PgPool>, Extension(actor): Extension<UserId>) -> Reply {
    Ok(Json(json!({"count":dao::unread(&pool,actor).await?})))
}
