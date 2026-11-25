use super::{Auth, oidc, store};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};

pub fn routes(auth: Option<Auth>, assets: crate::assets::Assets) -> Router {
    Router::new()
        .route("/agent/authorize", post(super::agent::authorize))
        .route("/agent/token", post(super::agent::token))
        .route("/agent/me", get(super::agent::me))
        .route("/semantics/authorize", get(super::agent::browser_authorize))
        .route("/session", get(session))
        .route("/trace-preview/ticket", post(super::trace_preview::ticket))
        .route("/trace-preview/redeem", post(super::trace_preview::redeem))
        .route("/logout", post(logout))
        .route("/{provider}/login", get(login))
        .route("/{provider}/callback", get(callback))
        .layer(Extension(assets))
        .with_state(auth)
}

#[derive(Serialize)]
struct ProviderInfo<'a> {
    id: &'a str,
    label: &'a str,
}

#[derive(Deserialize)]
struct SessionQuery {
    #[serde(default)]
    workspace: bool,
    page: Option<String>,
}

async fn session(
    State(auth): State<Option<Auth>>,
    Extension(assets): Extension<crate::assets::Assets>,
    Query(query): Query<SessionQuery>,
    headers: HeaderMap,
) -> Response {
    let Some(auth) = auth else {
        return json(serde_json::json!({"required":false, "user":null, "providers":[]}));
    };
    match current_user(&auth, &headers).await {
        Ok(user) => {
            let mut providers: Vec<_> = auth
                .0
                .providers
                .values()
                .map(|p| ProviderInfo {
                    id: &p.id,
                    label: &p.label,
                })
                .collect();
            providers.sort_by_key(|provider| provider.id);
            let page_access = async {
                let (Some(user), Some(uri)) = (&user, &query.page) else {
                    return None;
                };
                let access = browser_access(user.id);
                Some(
                    match assets
                        .page_access(&headers, uri, Some((user.id, &access)))
                        .await
                    {
                        Ok(decision) => decision,
                        Err(_) => {
                            serde_json::json!({"uri":uri, "error":"Unable to check page access."})
                        }
                    },
                )
            };
            let custom_pages = async {
                if !query.workspace {
                    return None;
                }
                let user = user.as_ref()?;
                match crate::telemetry::step(
                    "ats.db.pages.active",
                    crate::pages::active_paths(&auth.0.pool, user.id),
                )
                .await
                {
                    Ok(paths) => Some(paths),
                    Err(error) => {
                        eprintln!("ATS active page directory: {error}");
                        None
                    }
                }
            };
            let access_admin = if query.workspace {
                user.as_ref().map(|user| {
                    assets.embedded.as_ref().is_some_and(|service| {
                        service.access_admin(&auth.0.origin, &user.id.to_string())
                    })
                })
            } else {
                None
            };
            let (page_access, custom_pages) = tokio::join!(page_access, custom_pages);
            json(serde_json::json!({
                "required":true, "user":user, "providers":providers,
                "customPages":custom_pages, "pageAccess":page_access, "accessAdmin":access_admin
            }))
        }
        Err(error) => internal(error.into()),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Login {
    return_to: Option<String>,
}

async fn login(
    State(auth): State<Option<Auth>>,
    Path(id): Path<String>,
    Query(query): Query<Login>,
) -> Response {
    let Some(auth) = auth else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(provider) = auth.0.providers.get(&id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let result = async {
        let state = oidc::random()?;
        let nonce = oidc::random()?;
        let verifier = oidc::random()?;
        let url = oidc::authorize(&auth, provider, &state, &nonce, &verifier);
        let return_to = safe_return(query.return_to);
        store::save_attempt(
            &auth.0.pool,
            &oidc::hash(&state),
            &id,
            store::Attempt {
                nonce,
                verifier,
                return_to,
            },
        )
        .await?;
        let mut response = redirect(url.as_str());
        set_cookie(&mut response, &auth, auth.login_cookie(), &state, 300);
        Ok::<_, anyhow::Error>(response)
    }
    .await;
    result.unwrap_or_else(internal)
}

#[derive(Deserialize)]
struct Callback {
    state: Option<String>,
    code: Option<String>,
}

async fn callback(
    State(auth): State<Option<Auth>>,
    Path(id): Path<String>,
    Query(query): Query<Callback>,
    headers: HeaderMap,
) -> Response {
    let Some(auth) = auth else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let Some(provider) = auth.0.providers.get(&id) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let result = async {
        let (Some(state), Some(code)) = (query.state, query.code) else {
            return Ok(redirect("/?authError=login"));
        };
        if state.len() != 43 || cookie(&headers, auth.login_cookie()) != Some(state.as_str()) {
            return Ok(redirect("/?authError=login"));
        }
        let Some(attempt) = store::consume_attempt(&auth.0.pool, &oidc::hash(&state), &id).await?
        else {
            return Ok(redirect("/?authError=login"));
        };
        let identity =
            match oidc::exchange(&auth, provider, &code, &attempt.verifier, &attempt.nonce).await {
                Ok(identity) => identity,
                Err(error) => {
                    eprintln!("ATS OIDC callback failed for {id}: {error}");
                    return Ok(redirect("/?authError=login"));
                }
            };
        if !identity.email_verified
            || !provider
                .allowed_emails
                .contains(&identity.email.to_ascii_lowercase())
        {
            return Ok(redirect("/?authError=access"));
        }
        let token = oidc::random()?;
        let avatar = identity.avatar_url();
        store::create_session(
            &auth.0.pool,
            &oidc::hash(&token),
            &id,
            store::Profile {
                issuer: &provider.issuer,
                subject: &identity.sub,
                id_seed: identity.user_id_seed(provider),
                email: &identity.email,
                display_name: identity
                    .name
                    .as_deref()
                    .filter(|name| !name.trim().is_empty())
                    .unwrap_or(&identity.email),
                avatar_url: avatar.as_ref().map(url::Url::as_str),
            },
        )
        .await?;
        if let Some(old) = cookie(&headers, auth.session_cookie()) {
            store::logout(&auth.0.pool, &oidc::hash(old)).await?;
        }
        let mut response = redirect(&attempt.return_to);
        set_cookie(&mut response, &auth, auth.session_cookie(), &token, 43200);
        Ok::<_, anyhow::Error>(response)
    }
    .await;
    let mut response = result.unwrap_or_else(internal);
    set_cookie(&mut response, &auth, auth.login_cookie(), "", 0);
    response
}

async fn logout(State(auth): State<Option<Auth>>, headers: HeaderMap) -> Response {
    let Some(auth) = auth else {
        return StatusCode::NOT_FOUND.into_response();
    };
    if !same_origin(&auth, &headers) {
        return StatusCode::FORBIDDEN.into_response();
    }
    if let Ok(Some(user)) = current_user(&auth, &headers).await
        && let Err(error) =
            sqlx::query("UPDATE auth_agent_grants SET revoked=true WHERE user_id=$1")
                .bind(user.id)
                .execute(&auth.0.pool)
                .await
    {
        return internal(error.into());
    }
    if let Ok(Some(user)) = current_user(&auth, &headers).await
        && let Err(error) = sqlx::query("DELETE FROM auth_agent_codes WHERE user_id=$1")
            .bind(user.id)
            .execute(&auth.0.pool)
            .await
    {
        return internal(error.into());
    }
    if let Some(token) = cookie(&headers, auth.session_cookie())
        && let Err(error) = store::logout(&auth.0.pool, &oidc::hash(token)).await
    {
        return internal(error.into());
    }
    let mut response = json(serde_json::json!({"ok":true}));
    set_cookie(&mut response, &auth, auth.session_cookie(), "", 0);
    response
}

fn browser_access(user: super::UserId) -> super::AssetAccess {
    super::AssetAccess {
        prefixes: vec!["recruitment".into(), super::personal_prefix(user)],
        can_query: true,
    }
}

pub async fn require_session(
    State(auth): State<Option<Auth>>,
    mut request: Request,
    next: Next,
) -> Response {
    let Some(auth) = auth else {
        return next.run(request).await;
    };
    let bearer = request.headers().contains_key(header::AUTHORIZATION);
    let resolved = if bearer {
        crate::telemetry::step(
            "ats.auth.bearer",
            super::agent::authenticate_context(&auth, request.headers()),
        )
        .await
        .map_err(|_| sqlx::Error::RowNotFound)
    } else {
        current_user(&auth, request.headers()).await.map(|user| {
            user.map(|user| {
                let access = browser_access(user.id);
                (user, access)
            })
        })
    };
    let (user, assets) = match resolved {
        Ok(Some(user)) => user,
        Ok(None) => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"message":"Sign in to continue."})),
            )
                .into_response();
        }
        Err(_) if bearer => {
            return (
                StatusCode::UNAUTHORIZED,
                Json(serde_json::json!({"message":"Authentication required."})),
            )
                .into_response();
        }
        Err(error) => return internal(error.into()),
    };
    if !bearer
        && !matches!(
            *request.method(),
            Method::GET | Method::HEAD | Method::OPTIONS
        )
        && !same_origin(&auth, request.headers())
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let uri = request
        .extensions()
        .get::<axum::extract::OriginalUri>()
        .map(|u| &u.0)
        .unwrap_or(request.uri());
    let segments: Vec<_> = uri.path().trim_matches('/').split('/').collect();
    if let ["api", domain, raw_id, ..] = segments.as_slice() {
        let permission=match *domain {
            "applications" if *raw_id == "pipeline" && segments.len() == 3 => Ok(()),
            "jobs" | "applications" | "interviews" => match uuid::Uuid::parse_str(raw_id) {
                Ok(id)=>match *domain {
                    "jobs"=>super::access::job(&auth.0.pool,user.id,id).await,
                    "applications" if segments.get(5)==Some(&"video") && segments.get(3)==Some(&"activities") =>
                        match segments.get(4).and_then(|value| uuid::Uuid::parse_str(value).ok()) {
                            Some(arrangement)=>super::access::interview(&auth.0.pool,user.id,id,arrangement).await,
                            None=>Err(crate::http::ApiError::NotFound("Interview not found.")),
                        },
                    "applications"=>match (request.method(), segments.get(3).copied()) {
                        (&Method::GET | &Method::HEAD | &Method::OPTIONS, _)
                        | (_, Some("activities" | "interview-arrangements" | "interview-feedback" | "resume-evaluations")) =>
                            super::access::application(&auth.0.pool,user.id,id).await,
                        _ => async {
                            let mut conn=auth.0.pool.acquire().await?;
                            super::access::require_application_job_member(&mut conn,Some(user.id),id).await
                        }.await,
                    },
                    _=>match sqlx::query_as::<_,(uuid::Uuid,uuid::Uuid)>("SELECT a.application_id,a.id FROM interview_rooms r JOIN interview_arrangements a ON a.id=r.arrangement_id WHERE r.id=$1").bind(id).fetch_optional(&auth.0.pool).await {
                        Ok(Some((app,arrangement)))=>super::access::interview(&auth.0.pool,user.id,app,arrangement).await,
                        Ok(None)=>Err(crate::http::ApiError::NotFound("Interview not found.")),
                        Err(e)=>Err(e.into()),
                    },
                },
                Err(_)=>Err(crate::http::ApiError::NotFound("Record not found.")),
            },
            _=>Ok(()),
        };
        if let Err(error) = permission {
            return error.into_response();
        }
    }
    request.extensions_mut().insert(user.id);
    request.extensions_mut().insert(assets);
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

pub(super) async fn current_user(
    auth: &Auth,
    headers: &HeaderMap,
) -> sqlx::Result<Option<store::User>> {
    let user = if let Some(token) =
        cookie(headers, auth.session_cookie()).filter(|token| token.len() == 43)
    {
        crate::telemetry::step(
            "ats.auth.session",
            store::session(&auth.0.pool, &oidc::hash(token)),
        )
        .await?
    } else {
        super::trace_preview::user(auth, headers).await?
    };
    Ok(user.filter(|user| {
        auth.0
            .providers
            .get(&user.provider_id)
            .is_some_and(|provider| {
                provider
                    .allowed_emails
                    .contains(&user.email.to_ascii_lowercase())
            })
    }))
}

fn safe_return(target: Option<String>) -> String {
    target
        .filter(|s| {
            s.len() <= 2048
                && s.starts_with('/')
                && !s.starts_with("//")
                && !s.contains('\\')
                && s.bytes().all(|b| b.is_ascii() && !b.is_ascii_control())
        })
        .unwrap_or_else(|| "/talent".to_owned())
}

pub(super) fn cookie<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|entry| entry.trim().split_once('='))
        .find_map(|(key, value)| (key == name).then_some(value))
}

fn set_cookie(response: &mut Response, auth: &Auth, name: &str, value: &str, max_age: u32) {
    let secure = if auth.0.secure { "; Secure" } else { "" };
    let cookie =
        format!("{name}={value}; Max-Age={max_age}; Path=/; HttpOnly; SameSite=Lax{secure}");
    response.headers_mut().append(
        header::SET_COOKIE,
        HeaderValue::from_str(&cookie).expect("valid session cookie"),
    );
}

pub(super) fn same_origin(auth: &Auth, headers: &HeaderMap) -> bool {
    headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok())
        == Some(auth.0.origin.as_str())
}

fn redirect(target: &str) -> Response {
    let mut response = Redirect::to(target).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response.headers_mut().insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

fn json(value: serde_json::Value) -> Response {
    let mut response = Json(value).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

fn internal(error: anyhow::Error) -> Response {
    eprintln!("ATS auth error: {error}");
    (
        StatusCode::INTERNAL_SERVER_ERROR,
        Json(serde_json::json!({"message":"Authentication is temporarily unavailable."})),
    )
        .into_response()
}
