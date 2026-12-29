use super::Assets;
use crate::http::ApiError;
use axum::{
    Extension, Json, Router,
    extract::{OriginalUri, Query, Request, State},
    http::HeaderMap,
    middleware::Next,
    response::{IntoResponse, Response},
    routing::get,
};
use serde_json::Value;

pub fn routes(state: Assets) -> Router {
    Router::new()
        .route("/catalog", get(catalog))
        .route("/workspace", get(workspace))
        .route("/workspace/index", get(workspace_assets))
        .route("/page-access", get(page_access))
        .route("/access/principals", get(access_principals))
        .with_state(state)
}
async fn access_principals(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    if headers.contains_key("authorization") {
        return Err(ApiError::Forbidden(
            "Use the ATS workspace to manage permissions.",
        ));
    }
    let service = state.embedded.as_ref().ok_or(ApiError::Unavailable(
        "Permission administration is unavailable.",
    ))?;
    let roles = service
        .access_role_ids(&state.application_origin(), &actor.to_string())
        .await
        .map_err(|_| ApiError::Forbidden("Permission administration is restricted."))?;
    let users: Vec<(String, String)> = sqlx::query_as(
        "SELECT id, COALESCE(NULLIF(btrim(display_name), ''), id) FROM workspace_users ORDER BY lower(display_name), id"
    ).fetch_all(&state.pool).await?;
    let users: Vec<_> = users
        .into_iter()
        .map(|(id, label)| serde_json::json!({"id":id,"label":label}))
        .collect();
    Ok(Json(serde_json::json!({"users":users,"roles":roles})))
}

async fn catalog(State(state): State<Assets>, headers: HeaderMap) -> Result<Json<Value>, ApiError> {
    state.catalog(&headers).await.map(Json)
}

async fn workspace(
    State(state): State<Assets>,
    headers: HeaderMap,
    actor: Option<Extension<crate::auth::UserId>>,
    access: Option<Extension<crate::auth::AssetAccess>>,
) -> Result<Response, ApiError> {
    let actor = actor
        .zip(access.as_ref())
        .map(|(actor, access)| (actor.0, &access.0));
    if !state
        .check_access(&headers, "PAGE", "/semantics", actor)
        .await?
    {
        return Err(ApiError::Forbidden(
            "This page is not available to your account.",
        ));
    }
    let catalog = state.workspace_catalog(&headers, actor).await?;
    crate::telemetry::step("ats.semantics.workspace.encode", async {
        Ok(Json(catalog).into_response())
    })
    .await
}

#[derive(serde::Deserialize)]
struct WorkspaceAsset {
    asset: Option<String>,
}

async fn workspace_assets(
    State(state): State<Assets>,
    headers: HeaderMap,
    actor: Option<Extension<crate::auth::UserId>>,
    access: Option<Extension<crate::auth::AssetAccess>>,
    Query(query): Query<WorkspaceAsset>,
) -> Result<Response, ApiError> {
    let actor = actor
        .zip(access.as_ref())
        .map(|(actor, access)| (actor.0, &access.0));
    if !state
        .check_access(&headers, "PAGE", "/semantics", actor)
        .await?
    {
        return Err(ApiError::Forbidden(
            "This page is not available to your account.",
        ));
    }
    let result = state
        .workspace_assets(&headers, actor, query.asset.as_deref())
        .await?;
    crate::telemetry::step("ats.semantics.workspace.assets.encode", async {
        Ok(Json(result).into_response())
    })
    .await
}

#[derive(serde::Deserialize)]
struct PageRequest {
    uri: String,
}

async fn page_access(
    State(state): State<Assets>,
    headers: HeaderMap,
    actor: Option<Extension<crate::auth::UserId>>,
    access: Option<Extension<crate::auth::AssetAccess>>,
    Query(input): Query<PageRequest>,
) -> Result<Json<Value>, ApiError> {
    state
        .page_access(
            &headers,
            &input.uri,
            actor
                .zip(access.as_ref())
                .map(|(actor, access)| (actor.0, &access.0)),
        )
        .await
        .map(Json)
}

pub async fn enforce(State(state): State<Assets>, request: Request, next: Next) -> Response {
    let original = request
        .extensions()
        .get::<OriginalUri>()
        .map(|uri| &uri.0)
        .unwrap_or(request.uri());
    let path = original.path().trim_end_matches('/');
    if matches!(path, "/api/semantics" | "/api/sql")
        || path.starts_with("/api/semantics/")
        || path.starts_with("/api/sql/")
    {
        return next.run(request).await;
    }
    match state
        .check_access(
            request.headers(),
            request.method().as_str(),
            path,
            request
                .extensions()
                .get::<crate::auth::UserId>()
                .copied()
                .zip(request.extensions().get::<crate::auth::AssetAccess>()),
        )
        .await
    {
        Ok(true) => next.run(request).await,
        Ok(false) => {
            ApiError::Forbidden("This resource is not available to your account.").into_response()
        }
        Err(error) => error.into_response(),
    }
}

pub fn admin(router: Router, issuer: String) -> Router {
    router.layer(axum::middleware::from_fn(
        move |mut request: Request, next: Next| {
            let issuer = issuer.clone();
            async move {
                let Some(user) = request.extensions().get::<crate::auth::UserId>().copied() else {
                    return ApiError::Unauthorized("Sign in to manage permissions.")
                        .into_response();
                };
                if request.headers().contains_key("authorization") {
                    return ApiError::Forbidden("Use the ATS workspace to manage permissions.")
                        .into_response();
                }
                request
                    .extensions_mut()
                    .insert(semantics_service::Principal {
                        sub: user.to_string(),
                        iss: issuer,
                        aud: Value::Null,
                        exp: 0,
                        scope: String::new(),
                        assets: vec![],
                    });
                next.run(request).await
            }
        },
    ))
}
