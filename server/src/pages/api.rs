use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

pub fn routes(state: Assets, targets: Router) -> Router {
    Router::new()
        .route("/builds", post(begin).get(list))
        .route("/builds/{id}/files", post(upload))
        .route("/builds/{id}/activate", post(activate))
        .route("/open", get(open))
        .route("/source", post(super::source::read))
        .route("/builds/{id}/source", post(super::source::begin))
        .route("/builds/{id}/source/files", post(super::source::upload))
        .route(
            "/builds/{id}/source/complete",
            post(super::source::complete),
        )
        .route("/resolve", post(resolve))
        .route("/invoke", post(invoke).layer(Extension(targets)))
        .with_state(state)
}
pub async fn ready_files(
    State(pool): State<sqlx::PgPool>,
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let uri = request
        .extensions()
        .get::<axum::extract::OriginalUri>()
        .map(|value| &value.0)
        .unwrap_or(request.uri());
    let id = uri
        .path()
        .strip_prefix("/page-files/")
        .and_then(|path| path.split('/').next())
        .and_then(|id| Uuid::parse_str(id).ok());
    let Some(id) = id else {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    };
    if !sqlx::query_scalar::<_, bool>("SELECT ready FROM user_page_builds WHERE id=$1")
        .bind(id)
        .fetch_optional(&pool)
        .await
        .ok()
        .flatten()
        .unwrap_or(false)
    {
        return axum::http::StatusCode::NOT_FOUND.into_response();
    }
    next.run(request).await
}
async fn invoke(
    State(s): State<Assets>,
    Extension(targets): Extension<Router>,
    headers: HeaderMap,
    Json(input): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    s.invoke(&headers, &input, targets).await.map(Json)
}
async fn begin(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Json(input): Json<super::service::Begin>,
) -> Result<Json<Value>, ApiError> {
    super::service::begin(&s, actor, &access, input)
        .await
        .map(Json)
}
async fn upload(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    Json(input): Json<super::service::Chunk>,
) -> Result<Json<Value>, ApiError> {
    super::service::upload(&s, actor, &access, id, input)
        .await
        .map(Json)
}
async fn activate(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    super::service::activate(&s, actor, &access, &headers, id)
        .await
        .map(Json)
}
async fn list(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
) -> Result<Response, ApiError> {
    type BuildRow = (Uuid, String, String, bool, Value, bool);
    let rows: Vec<BuildRow> = crate::telemetry::step("ats.db.pages.list", sqlx::query_as("SELECT b.id,b.name,b.version,b.ready,b.files,p.build_id IS NOT NULL FROM user_page_builds b LEFT JOIN user_pages p ON p.build_id=b.id AND p.owner_id=b.owner_id WHERE b.owner_id=$1 ORDER BY b.created_at DESC").bind(actor).fetch_all(&s.pool)).await?;
    crate::telemetry::step("ats.pages.list.encode", async { Ok(Json(
        json!({"namespace":format!("users/{actor}"),"builds":rows.into_iter().map(|(id,name,version,ready,files,active)|json!({"id":id,"assetPath":format!("users/{actor}/pages/{name}"),"namespace":format!("users/{actor}"),"name":name,"version":version,"ready":ready,"active":active,"files":files})).collect::<Vec<_>>()}),
    ).into_response()) }).await
}
#[derive(Deserialize)]
struct Asset {
    asset_path: String,
}
async fn open(State(s): State<Assets>, Query(q): Query<Asset>) -> Result<Json<Value>, ApiError> {
    crate::telemetry::step("ats.pages.open", super::service::open(&s, &q.asset_path))
        .await
        .map(Json)
}
async fn resolve(
    State(s): State<Assets>,
    Json(input): Json<Value>,
) -> Result<Json<Value>, ApiError> {
    // Sharing a page shares its code/contract. API calls retain the viewer's identity.
    let path = input["asset_path"]
        .as_str()
        .ok_or_else(|| ApiError::Invalid("Page asset missing.".into()))?;
    let page = super::service::open(&s, path).await?;
    let path = page["assetPath"]
        .as_str()
        .ok_or(ApiError::NotFound("Page not found."))?;
    let params = input
        .get("params")
        .filter(|v| v.is_object())
        .cloned()
        .unwrap_or_else(|| json!({}));
    Ok(Json(
        json!({"kind":"page","asset_path":path,"view":"main","method":if params.as_object().is_some_and(|p|p.is_empty()) {"get_state"} else {"apply_params"},"params":params,"target":{"origin":s.application_origin(),"route":format!("/mf/{path}"),"handler":"mf-page"},"buildId":page["buildId"],"public":{"section":"main"}}),
    ))
}
