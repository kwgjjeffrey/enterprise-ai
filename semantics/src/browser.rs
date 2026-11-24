//! Browser adapter for the application's existing auth/PKCE grant, not a separate identity store.
use crate::{
    AppState,
    auth::{Auth, Principal},
    http::Error,
};
use axum::{
    Extension, Json, Router,
    extract::{Query, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Redirect, Response},
    routing::{delete, get},
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, sync::Arc};
use tokio::sync::Mutex;
use tower_http::services::ServeDir;

const SESSION: &str = "semantics_session";
const LOGIN: &str = "semantics_login";
const SESSION_SECONDS: u64 = 12 * 60 * 60;

#[derive(Clone, Deserialize)]
pub struct AuthConfig {
    pub public_origin: url::Url,
    pub authorization_url: url::Url,
    pub token_url: url::Url,
}
#[derive(Clone)]
struct Browser {
    auth: Auth,
    config: Option<AuthConfig>,
    client: reqwest::Client,
    pending: Arc<Mutex<HashMap<String, Pending>>>,
    sessions: Arc<Mutex<HashMap<String, Session>>>,
}
struct Pending {
    verifier: String,
    return_to: String,
    expires: u64,
}
#[derive(Clone)]
struct Session {
    expires: u64,
    credentials: Arc<Mutex<Credentials>>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Credentials {
    access_token: String,
    refresh_token: String,
    expires_at: u64,
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_secs()
}
fn unauthorized() -> Error {
    Error(StatusCode::UNAUTHORIZED, "Sign in to view metadata.".into())
}
fn random() -> Result<String, Error> {
    let mut bytes = [0; 32];
    SystemRandom::new().fill(&mut bytes).map_err(|_| {
        Error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Unable to start sign-in.".into(),
        )
    })?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
fn allowed_url(url: &url::Url) -> bool {
    (url.scheme() == "https"
        || (url.scheme() == "http" && matches!(url.host_str(), Some("127.0.0.1" | "localhost"))))
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}
fn return_path(value: &str) -> String {
    if value.len() <= 2048
        && (value == "/" || value.starts_with("/?"))
        && !value.chars().any(char::is_control)
    {
        value.into()
    } else {
        "/".into()
    }
}
fn value<'a>(headers: &'a HeaderMap, name: &str) -> Option<&'a str> {
    headers
        .get("cookie")?
        .to_str()
        .ok()?
        .split(';')
        .find_map(|v| {
            v.trim()
                .split_once('=')
                .filter(|(key, _)| *key == name)
                .map(|(_, value)| value)
        })
}
fn cookie(name: &str, value: &str, path: &str, secure: bool, max_age: u64) -> HeaderValue {
    HeaderValue::from_str(&format!(
        "{name}={value}; Path={path}; HttpOnly; SameSite=Lax; Max-Age={max_age}{}",
        if secure { "; Secure" } else { "" }
    ))
    .expect("opaque cookie")
}
fn origin(headers: &HeaderMap) -> Result<url::Url, Error> {
    let origin = headers
        .get("origin")
        .and_then(|h| h.to_str().ok())
        .and_then(|h| url::Url::parse(h).ok());
    let host = headers.get("host").and_then(|h| h.to_str().ok());
    origin
        .filter(|o| {
            Some(&o[url::Position::BeforeHost..url::Position::AfterPort]) == host && allowed_url(o)
        })
        .ok_or_else(|| {
            Error(
                StatusCode::FORBIDDEN,
                "Use the same-origin metadata browser.".into(),
            )
        })
}
impl Browser {
    async fn verify(&self, token: &str) -> Result<Principal, Error> {
        let mut headers = HeaderMap::new();
        headers.insert(
            "authorization",
            HeaderValue::from_str(&format!("Bearer {token}")).map_err(|_| unauthorized())?,
        );
        self.auth.verify(&headers).await
    }
    async fn exchange(&self, payload: serde_json::Value) -> Result<Credentials, Error> {
        let config = self.config.as_ref().ok_or_else(unauthorized)?;
        let response = self
            .client
            .post(config.token_url.clone())
            .json(&payload)
            .send()
            .await
            .map_err(|_| {
                Error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Sign-in is temporarily unavailable. Please retry.".into(),
                )
            })?;
        if !response.status().is_success() {
            return Err(unauthorized());
        }
        response.json().await.map_err(|_| unauthorized())
    }
}

pub fn static_files() -> ServeDir {
    let root = std::env::var_os("SEMANTICS_WEB_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| {
            std::env::current_exe()
                .expect("executable path")
                .parent()
                .expect("executable directory")
                .join("web")
        });
    ServeDir::new(root)
}
pub fn router(state: AppState, auth: Auth, config: Option<AuthConfig>) -> anyhow::Result<Router> {
    if let Some(c) = &config {
        anyhow::ensure!(
            [&c.public_origin, &c.authorization_url, &c.token_url]
                .iter()
                .all(|u| allowed_url(u)),
            "Browser auth endpoints require HTTPS or loopback"
        );
        anyhow::ensure!(
            c.public_origin.path() == "/"
                && c.public_origin.query().is_none()
                && c.authorization_url.query().is_none()
                && c.token_url.query().is_none(),
            "Browser auth URLs must not contain query parameters"
        );
    }
    let browser = Browser {
        auth,
        config,
        client: reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .build()?,
        pending: Arc::new(Mutex::new(HashMap::new())),
        sessions: Arc::new(Mutex::new(HashMap::new())),
    };
    let reads = Router::new()
        .merge(crate::access::routes())
        .route("/view", get(crate::metadata::browser_view))
        .route("/source", get(crate::metadata::source))
        .route(
            "/session",
            get(
                |State(s): State<AppState>, Extension(p): Extension<Principal>| async move {
                    let admin = s.access.as_ref().is_some_and(|access| access.admin(&p));
                    Json(json!({"subject":p.sub,"expires_at":p.exp,"access_admin":admin}))
                },
            ),
        )
        .with_state(state)
        .route_layer(middleware::from_fn_with_state(
            browser.clone(),
            require_session,
        ));
    Ok(Router::new()
        .nest("/api", reads)
        .route("/api/session", delete(sign_out))
        .route("/auth/login", get(login))
        .route("/auth/callback", get(callback))
        .with_state(browser)
        .layer(middleware::from_fn(no_store)))
}
async fn no_store(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert("cache-control", HeaderValue::from_static("no-store"));
    response
        .headers_mut()
        .insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    response
}
#[derive(Deserialize)]
struct LoginQuery {
    return_to: Option<String>,
}
async fn login(
    State(browser): State<Browser>,
    Query(query): Query<LoginQuery>,
) -> Result<Response, Error> {
    let config = browser.config.as_ref().ok_or_else(|| {
        Error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Application sign-in is not configured.".into(),
        )
    })?;
    let (state, verifier) = (random()?, random()?);
    let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let mut pending = browser.pending.lock().await;
    pending.retain(|_, p| p.expires > now());
    if pending.len() >= 1024 {
        return Err(Error(
            StatusCode::TOO_MANY_REQUESTS,
            "Please retry sign-in shortly.".into(),
        ));
    }
    pending.insert(
        state.clone(),
        Pending {
            verifier,
            return_to: return_path(query.return_to.as_deref().unwrap_or("/")),
            expires: now() + 600,
        },
    );
    let mut target = config.authorization_url.clone();
    target
        .query_pairs_mut()
        .append_pair("state", &state)
        .append_pair("challenge", &challenge);
    let mut response = Redirect::to(target.as_str()).into_response();
    response.headers_mut().insert(
        "set-cookie",
        cookie(
            LOGIN,
            &state,
            "/ui/auth",
            config.public_origin.scheme() == "https",
            600,
        ),
    );
    Ok(response)
}
#[derive(Deserialize)]
struct CallbackQuery {
    code: String,
    state: String,
}
async fn finish_callback(
    browser: &Browser,
    headers: &HeaderMap,
    input: CallbackQuery,
) -> Result<Response, Error> {
    let config = browser.config.as_ref().ok_or_else(unauthorized)?;
    if value(headers, LOGIN) != Some(input.state.as_str()) {
        return Err(unauthorized());
    }
    let pending = browser
        .pending
        .lock()
        .await
        .remove(&input.state)
        .filter(|p| p.expires > now())
        .ok_or_else(unauthorized)?;
    let credentials = browser.exchange(json!({"code":input.code,"verifier":pending.verifier,"redirectUri":config.public_origin.join("/ui/auth/callback").expect("callback")})).await?;
    let principal = browser.verify(&credentials.access_token).await?;
    if !principal
        .scope
        .split_whitespace()
        .any(|s| s == "assets:read")
    {
        return Err(unauthorized());
    }
    let id = random()?;
    let mut sessions = browser.sessions.lock().await;
    sessions.retain(|_, s| s.expires > now());
    if sessions.len() >= 1024 {
        return Err(Error(
            StatusCode::TOO_MANY_REQUESTS,
            "Please retry sign-in shortly.".into(),
        ));
    }
    sessions.insert(
        id.clone(),
        Session {
            expires: now() + SESSION_SECONDS,
            credentials: Arc::new(Mutex::new(credentials)),
        },
    );
    let mut response = Redirect::to(&pending.return_to).into_response();
    response.headers_mut().append(
        "set-cookie",
        cookie(
            SESSION,
            &id,
            "/ui/api",
            config.public_origin.scheme() == "https",
            SESSION_SECONDS,
        ),
    );
    Ok(response)
}
async fn callback(
    State(browser): State<Browser>,
    headers: HeaderMap,
    Query(input): Query<CallbackQuery>,
) -> Response {
    let mut response = finish_callback(&browser, &headers, input)
        .await
        .unwrap_or_else(|_| Redirect::to("/?authError=signin").into_response());
    let secure = browser
        .config
        .as_ref()
        .is_some_and(|c| c.public_origin.scheme() == "https");
    response
        .headers_mut()
        .append("set-cookie", cookie(LOGIN, "", "/ui/auth", secure, 0));
    response
}
async fn sign_out(State(browser): State<Browser>, headers: HeaderMap) -> Result<Response, Error> {
    let origin = origin(&headers)?;
    if let Some(id) = value(&headers, SESSION) {
        browser.sessions.lock().await.remove(id);
    }
    let mut response = StatusCode::NO_CONTENT.into_response();
    response.headers_mut().insert(
        "set-cookie",
        cookie(SESSION, "", "/ui/api", origin.scheme() == "https", 0),
    );
    Ok(response)
}
async fn session_principal(browser: &Browser, headers: &HeaderMap) -> Result<Principal, Error> {
    let id = value(headers, SESSION).ok_or_else(unauthorized)?;
    let session = browser
        .sessions
        .lock()
        .await
        .get(id)
        .filter(|s| s.expires > now())
        .cloned()
        .ok_or_else(unauthorized)?;
    // Serialize refresh rotation for concurrent file/source reads from this same session.
    let mut credentials = session.credentials.lock().await;
    if credentials.expires_at <= now() + 30 {
        *credentials = browser
            .exchange(json!({"refreshToken":credentials.refresh_token}))
            .await?;
    }
    browser.verify(&credentials.access_token).await
}
async fn require_session(
    State(browser): State<Browser>,
    mut request: Request,
    next: Next,
) -> Response {
    if !matches!(
        *request.method(),
        axum::http::Method::GET | axum::http::Method::HEAD
    ) && origin(request.headers()).is_err()
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    match session_principal(&browser, request.headers()).await {
        Ok(p) => {
            request.extensions_mut().insert(p);
            next.run(request).await
        }
        Err(error) => error.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn mutations_require_exact_origin_and_secure_transport() {
        for (host, value, allowed) in [
            ("semantics.example", "https://semantics.example", true),
            ("semantics.example", "https://evil.example", false),
            ("semantics.example", "http://semantics.example", false),
            ("127.0.0.1:4210", "http://127.0.0.1:4210", true),
            ("127.0.0.1:4210", "http://127.0.0.1:4211", false),
        ] {
            let mut headers = HeaderMap::new();
            headers.insert("host", host.parse().unwrap());
            headers.insert("origin", value.parse().unwrap());
            assert_eq!(origin(&headers).is_ok(), allowed);
        }
        assert!(origin(&HeaderMap::new()).is_err());
        assert!(
            cookie(SESSION, "opaque", "/ui/api", true, 30)
                .to_str()
                .unwrap()
                .contains("HttpOnly; SameSite=Lax; Max-Age=30; Secure")
        );
    }
    #[test]
    fn login_returns_only_to_local_explorer_and_state_uses_pkce_entropy() {
        for p in [
            "https://evil.example",
            "//evil.example",
            "/ui/auth/callback",
            "/?asset=a\r\nLocation: evil",
        ] {
            assert_eq!(return_path(p), "/")
        }
        assert_eq!(
            return_path("/?asset=app%2Ffile&mode=source"),
            "/?asset=app%2Ffile&mode=source"
        );
        let verifier = random().unwrap();
        assert_eq!(verifier.len(), 43);
        assert_ne!(random().unwrap(), verifier);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        assert_eq!(challenge.len(), 43);
    }
}
