use super::{dao, model::*, service};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, header},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

pub fn routes(s: Assets) -> Router {
    Router::new()
        .route("/", get(list))
        .route("/detail", get(detail))
        .merge(super::local::routes())
        .route("/begin", post(begin))
        .route("/upload", post(upload))
        .route("/publish", post(publish))
        .route("/share", post(share))
        .route("/revoke", post(revoke))
        .route("/inspect", post(inspect))
        .route("/download", post(download))
        .route("/install", post(install))
        .layer(axum::middleware::from_fn(
            |req: axum::extract::Request, next: axum::middleware::Next| async move {
                let mut res = next.run(req).await;
                res.headers_mut().insert(
                    header::CACHE_CONTROL,
                    header::HeaderValue::from_static("private, no-store"),
                );
                res
            },
        ))
        .with_state(s)
}
type Out = Result<Json<Value>, ApiError>;
async fn list(State(s): State<Assets>, Extension(actor): Extension<UserId>) -> Out {
    Ok(Json(
        json!({"apps":dao::directory(&s.pool,actor).await?,"userId":actor}),
    ))
}
async fn detail(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    Query(t): Query<Target>,
) -> Out {
    service::detail(&s, actor, &access, t).await.map(Json)
}
async fn begin(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    Json(m): Json<Manifest>,
) -> Out {
    service::begin(&s, actor, &access, m).await.map(Json)
}
async fn upload(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<Upload>,
) -> Out {
    if input.content.len() > 4 * CHUNK.div_ceil(3) {
        return Err(invalid("Component chunk too large."));
    }
    let bytes = STANDARD
        .decode(&input.content)
        .map_err(|_| invalid("Invalid component encoding."))?;
    dao::put(&s.pool, actor, &input, &bytes).await?;
    Ok(Json(json!({"part":input.part,"received":bytes.len()})))
}
async fn publish(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    Json(input): Json<Id>,
) -> Out {
    let release = dao::owned(&s.pool, actor, input.release_id).await?;
    if release.manifest.page_id().is_some()
        && !access.permits(&[format!("users/{actor}/pages/{}", release.manifest.name)])
    {
        return Err(ApiError::Forbidden(
            "This credential cannot manage the page.",
        ));
    }
    let app = dao::publish(&s.pool, actor, release.id).await?;
    Ok(Json(app.description()))
}
async fn share(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    Json(t): Json<Target>,
) -> Out {
    service::share(&s, actor, &access, t).await.map(Json)
}
async fn revoke(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Json(input): Json<Id>,
) -> Out {
    Ok(Json(
        json!({"revoked":dao::revoke(&s.pool,actor,input.release_id).await?}),
    ))
}
async fn inspect(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Json(t): Json<Ticket>,
) -> Out {
    let mut info = dao::shared(&s.pool, &t).await?.description();
    info["userId"] = json!(actor);
    info["origin"] = json!(s.application_origin());
    Ok(Json(info))
}
async fn download(State(s): State<Assets>, Json(input): Json<Download>) -> Out {
    if !matches!(input.component.as_str(), "skill" | "local") {
        return Err(invalid(
            "Only Skills and local extensions can be downloaded.",
        ));
    }
    let release = dao::shared(
        &s.pool,
        &Ticket {
            code: input.code,
            digest: input.digest,
        },
    )
    .await?;
    let bytes = dao::bytes(&s.pool, release.id, &input.component, input.part).await?;
    Ok(Json(
        json!({"component":input.component,"part":input.part,"content":STANDARD.encode(bytes)}),
    ))
}
async fn install(
    State(s): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(t): Json<Ticket>,
) -> Out {
    service::install(&s, actor, &access, &headers, &t)
        .await
        .map(Json)
}

// The distribution directory is populated by the release build. Its allowlist
// deliberately excludes every user-produced file, installation and share.
pub fn downloads() -> Router {
    Router::new()
        .route(
            "/agent-apps/install.py",
            get(|| async { platform_file("install.py", "text/plain; charset=utf-8").await }),
        )
        .route("/agent-apps/builder/{file}", get(builder))
}
async fn builder(Path(file): Path<String>) -> Result<Response, ApiError> {
    let kind = match file.as_str() {
        "install.txt" | "bootstrap_skill_installation.py" => "text/plain; charset=utf-8",
        "agent-app-builder-release.json" => "application/json",
        name if name
            .strip_prefix("agent-app-builder-")
            .and_then(|v| v.strip_suffix(".tgz"))
            .is_some_and(super::model::version) =>
        {
            "application/gzip"
        }
        _ => return Err(dao::MISSING),
    };
    platform_file(&file, kind).await
}

async fn platform_file(file: &str, kind: &'static str) -> Result<Response, ApiError> {
    let dir = std::env::var_os("AGENT_APP_BUILDER_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| "/opt/recruitment/current/agent-app-builder".into());
    let bytes = tokio::fs::read(dir.join(file))
        .await
        .map_err(|_| ApiError::NotFound("Platform installer unavailable."))?;
    Ok((
        [
            (header::CONTENT_TYPE, kind),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            (header::CACHE_CONTROL, "no-cache"),
        ],
        bytes,
    )
        .into_response())
}
