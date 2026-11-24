//! First-party native client authorization. Codes use PKCE; refresh credentials rotate.
use super::{
    Auth,
    api::{current_user, same_origin},
    oidc, store,
};
use axum::{
    Json,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Redirect, Response},
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation, decode, encode};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::Arc;
use uuid::Uuid;

pub struct Keys {
    signing: EncodingKey,
    verifying: DecodingKey,
    pub audience: String,
    semantics_audience: String,
}
impl Keys {
    pub fn load(origin: &str) -> anyhow::Result<Option<Arc<Self>>> {
        let Some(private) = std::env::var_os("ATS_AGENT_PRIVATE_KEY") else {
            return Ok(None);
        };
        let public = std::env::var_os("ATS_AGENT_PUBLIC_KEY")
            .ok_or_else(|| anyhow::anyhow!("ATS_AGENT_PUBLIC_KEY is required"))?;
        Ok(Some(Arc::new(Self {
            signing: EncodingKey::from_rsa_pem(&std::fs::read(private)?)?,
            verifying: DecodingKey::from_rsa_pem(&std::fs::read(public)?)?,
            audience: origin.to_owned(),
            semantics_audience: std::env::var("ATS_SEMANTICS_ORIGIN")
                .unwrap_or_else(|_| "https://semantics.zhiyuanwangluo.online".into()),
        })))
    }
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Claims {
    pub sub: String,
    pub iss: String,
    pub aud: Vec<String>,
    pub exp: u64,
    pub iat: u64,
    pub sid: String,
    pub scope: String,
    pub assets: Vec<String>,
}
#[derive(Serialize, Deserialize)]
struct PreviewTicket {
    exp: u64,
    iss: String,
    aud: String,
    session_hash: String,
}

pub(super) fn preview_ticket(auth: &Auth, session_hash: String) -> anyhow::Result<String> {
    let keys = auth
        .0
        .agent
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("Preview signing unavailable"))?;
    Ok(encode(
        &Header::new(Algorithm::RS256),
        &PreviewTicket {
            exp: now() + 900,
            iss: auth.0.origin.clone(),
            aud: "ats-trace-preview".into(),
            session_hash,
        },
        &keys.signing,
    )?)
}

pub(super) fn preview_session_hash(auth: &Auth, token: &str) -> Option<String> {
    let keys = auth.0.agent.as_ref()?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.leeway = 0;
    validation.set_issuer(&[&auth.0.origin]);
    validation.set_audience(&["ats-trace-preview"]);
    Some(
        decode::<PreviewTicket>(token, &keys.verifying, &validation)
            .ok()?
            .claims
            .session_hash,
    )
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("clock")
        .as_secs()
}
fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({"message":message}))).into_response()
}
fn approved(auth: &Auth, user: &store::User) -> bool {
    auth.0
        .providers
        .get(&user.provider_id)
        .is_some_and(|p| p.allowed_emails.contains(&user.email.to_ascii_lowercase()))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Authorization {
    challenge: String,
    redirect_uri: String,
    state: String,
}
fn valid_callback(value: &str) -> bool {
    url::Url::parse(value).is_ok_and(|u| {
        u.scheme() == "http"
            && u.host_str() == Some("127.0.0.1")
            && u.port().is_some()
            && u.path() == "/api/auth/callback"
            && u.query().is_none()
            && u.fragment().is_none()
            && u.username().is_empty()
            && u.password().is_none()
    })
}

fn valid_proof(challenge: &str, state: &str) -> bool {
    challenge.len() == 43
        && challenge
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
        && (32..=128).contains(&state.len())
        && state
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
}

fn semantics_callback(origin: &str) -> anyhow::Result<url::Url> {
    let origin = url::Url::parse(origin)?;
    anyhow::ensure!(
        (origin.scheme() == "https"
            || (origin.scheme() == "http"
                && matches!(origin.host_str(), Some("127.0.0.1" | "localhost"))))
            && origin.host().is_some()
            && origin.path() == "/"
            && origin.query().is_none()
            && origin.fragment().is_none()
            && origin.username().is_empty()
            && origin.password().is_none(),
        "Invalid Semantics origin"
    );
    Ok(origin.join("/ui/auth/callback")?)
}

async fn issue_code(
    auth: &Auth,
    user: store::User,
    input: Authorization,
) -> anyhow::Result<url::Url> {
    let code = oidc::random()?;
    sqlx::query("DELETE FROM auth_agent_codes WHERE expires_at <= now()")
        .execute(&auth.0.pool)
        .await?;
    sqlx::query("INSERT INTO auth_agent_codes (code_hash,user_id,provider_id,challenge,redirect_uri) VALUES ($1,$2,$3,$4,$5)")
        .bind(oidc::hash(&code)).bind(user.id).bind(user.provider_id).bind(input.challenge).bind(&input.redirect_uri).execute(&auth.0.pool).await?;
    let mut redirect = url::Url::parse(&input.redirect_uri)?;
    redirect
        .query_pairs_mut()
        .append_pair("code", &code)
        .append_pair("state", &input.state);
    Ok(redirect)
}

#[derive(Deserialize)]
pub struct BrowserAuthorization {
    challenge: String,
    state: String,
}

/// First-party browser entry into the same session, approval policy and PKCE grant as agents.
/// The callback is fixed by server configuration, never supplied by the browser.
pub async fn browser_authorize(
    State(auth): State<Option<Auth>>,
    headers: HeaderMap,
    Query(input): Query<BrowserAuthorization>,
) -> Response {
    let Some(auth) = auth.filter(|a| a.0.agent.is_some()) else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Application sign-in is not configured.",
        );
    };
    if !valid_proof(&input.challenge, &input.state) {
        return error(StatusCode::BAD_REQUEST, "Invalid sign-in request.");
    }
    let callback =
        match semantics_callback(&auth.0.agent.as_ref().expect("keys").semantics_audience) {
            Ok(url) => url,
            Err(_) => {
                return error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Metadata sign-in is not configured.",
                );
            }
        };
    let response = match current_user(&auth, &headers).await {
        Ok(Some(user)) => match issue_code(
            &auth,
            user,
            Authorization {
                challenge: input.challenge,
                state: input.state,
                redirect_uri: callback.to_string(),
            },
        )
        .await
        {
            Ok(url) => Redirect::to(url.as_str()).into_response(),
            Err(_) => error(
                StatusCode::SERVICE_UNAVAILABLE,
                "Unable to complete sign-in. Please retry.",
            ),
        },
        Ok(None) => {
            let provider = auth.0.providers.keys().min().expect("configured provider");
            let return_to = format!(
                "/api/auth/semantics/authorize?{}",
                url::form_urlencoded::Serializer::new(String::new())
                    .append_pair("challenge", &input.challenge)
                    .append_pair("state", &input.state)
                    .finish()
            );
            let query = url::form_urlencoded::Serializer::new(String::new())
                .append_pair("returnTo", &return_to)
                .finish();
            Redirect::to(&format!("/api/auth/{provider}/login?{query}")).into_response()
        }
        Err(_) => error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Unable to check your account. Please retry.",
        ),
    };
    let mut response = response;
    response
        .headers_mut()
        .insert("cache-control", "no-store".parse().expect("header"));
    response
        .headers_mut()
        .insert("referrer-policy", "no-referrer".parse().expect("header"));
    response
}
pub async fn authorize(
    State(auth): State<Option<Auth>>,
    headers: HeaderMap,
    Json(input): Json<Authorization>,
) -> Response {
    let Some(auth) = auth.filter(|a| a.0.agent.is_some()) else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Native authorization is not configured.",
        );
    };
    if !same_origin(&auth, &headers) {
        return error(StatusCode::FORBIDDEN, "Invalid origin.");
    }
    let user = match current_user(&auth, &headers).await {
        Ok(Some(u)) => u,
        _ => {
            return error(
                StatusCode::UNAUTHORIZED,
                "Sign in to connect the local agent.",
            );
        }
    };
    if !valid_proof(&input.challenge, &input.state) || !valid_callback(&input.redirect_uri) {
        return error(
            StatusCode::BAD_REQUEST,
            "Invalid native authorization request.",
        );
    }
    let result = issue_code(&auth, user, input)
        .await
        .map(|redirect| Json(json!({"redirectUrl":redirect})).into_response());
    result.unwrap_or_else(|e| {
        eprintln!("native authorization failed: {e}");
        error(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Unable to authorize the local agent.",
        )
    })
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenRequest {
    pub code: Option<String>,
    pub verifier: Option<String>,
    pub redirect_uri: Option<String>,
    pub refresh_token: Option<String>,
}
#[derive(sqlx::FromRow)]
struct Code {
    user_id: crate::auth::UserId,
    provider_id: String,
    challenge: String,
    redirect_uri: String,
}
#[derive(sqlx::FromRow)]
struct Grant {
    id: Uuid,
    user_id: crate::auth::UserId,
    provider_id: String,
}
async fn profile<'e, E: sqlx::Executor<'e, Database = sqlx::Postgres>>(
    auth: &Auth,
    id: super::UserId,
    provider: String,
    executor: E,
) -> anyhow::Result<store::User> {
    let mut u:store::User=sqlx::query_as("SELECT id,email,display_name,avatar_url,''::text AS provider_id FROM auth_users WHERE id=$1").bind(id).fetch_one(executor).await?;
    u.provider_id = provider;
    anyhow::ensure!(approved(auth, &u), "account no longer approved");
    Ok(u)
}
pub async fn token(State(auth): State<Option<Auth>>, Json(input): Json<TokenRequest>) -> Response {
    let Some(auth) = auth.filter(|a| a.0.agent.is_some()) else {
        return error(
            StatusCode::SERVICE_UNAVAILABLE,
            "Native authorization is not configured.",
        );
    };
    let result=async {
        let refresh=oidc::random()?;
        let (grant,user)=if let Some(old)=input.refresh_token {
            let mut tx=auth.0.pool.begin().await?;
            let g:Grant=sqlx::query_as("SELECT id,user_id,provider_id FROM auth_agent_grants WHERE refresh_hash=$1 AND NOT revoked AND expires_at>now() FOR UPDATE").bind(oidc::hash(&old)).fetch_one(&mut *tx).await?;
            let user=profile(&auth,g.user_id,g.provider_id,&mut *tx).await?;
            sqlx::query("UPDATE auth_agent_grants SET refresh_hash=$1 WHERE id=$2").bind(oidc::hash(&refresh)).bind(g.id).execute(&mut *tx).await?;
            tx.commit().await?; (g.id,user)
        } else {
            let code=input.code.ok_or_else(||anyhow::anyhow!("code required"))?;
            let verifier=input.verifier.ok_or_else(||anyhow::anyhow!("verifier required"))?;
            anyhow::ensure!((43..=128).contains(&verifier.len()) && verifier.bytes().all(|c|c.is_ascii_alphanumeric() || b"-._~".contains(&c)),"invalid verifier");
            let mut tx=auth.0.pool.begin().await?;
            let c:Code=sqlx::query_as("SELECT user_id,provider_id,challenge,redirect_uri FROM auth_agent_codes WHERE code_hash=$1 AND expires_at>now() FOR UPDATE").bind(oidc::hash(&code)).fetch_one(&mut *tx).await?;
            anyhow::ensure!(oidc::hash(&verifier)==c.challenge && input.redirect_uri.as_deref()==Some(c.redirect_uri.as_str()),"invalid code binding");
            let user=profile(&auth,c.user_id,c.provider_id,&mut *tx).await?;
            sqlx::query("DELETE FROM auth_agent_codes WHERE code_hash=$1").bind(oidc::hash(&code)).execute(&mut *tx).await?;
            let id:Uuid=sqlx::query_scalar("INSERT INTO auth_agent_grants (user_id,provider_id,refresh_hash) VALUES ($1,$2,$3) RETURNING id").bind(user.id).bind(&user.provider_id).bind(oidc::hash(&refresh)).fetch_one(&mut *tx).await?;
            tx.commit().await?; (id,user)
        };
        let keys=auth.0.agent.as_ref().expect("keys"); let time=now();
        let claims=Claims { sub:user.id.to_string(),iss:auth.0.origin.clone(),aud:vec![keys.audience.clone(),keys.semantics_audience.clone()],iat:time,exp:time+600,sid:grant.to_string(),scope:"assets:read assets:invoke recruitment:api".into(),assets:vec!["recruitment".into(),super::personal_prefix(user.id)] };
        let access=encode(&Header::new(Algorithm::RS256),&claims,&keys.signing)?;
        Ok::<_,anyhow::Error>(Json(json!({"accessToken":access,"refreshToken":refresh,"expiresAt":claims.exp,"user":user})).into_response())
    }.await;
    let mut response = result.unwrap_or_else(|_| {
        error(
            StatusCode::UNAUTHORIZED,
            "Authorization expired or invalid. Reconnect the local agent.",
        )
    });
    response
        .headers_mut()
        .insert("cache-control", "no-store".parse().expect("header"));
    response
        .headers_mut()
        .insert("pragma", "no-cache".parse().expect("header"));
    response
}
pub async fn authenticate(auth: &Auth, headers: &HeaderMap) -> anyhow::Result<Option<store::User>> {
    Ok(authenticate_context(auth, headers)
        .await?
        .map(|(user, _)| user))
}
pub async fn authenticate_context(
    auth: &Auth,
    headers: &HeaderMap,
) -> anyhow::Result<Option<(store::User, super::AssetAccess)>> {
    let Some(value) = headers.get("Authorization").and_then(|v| v.to_str().ok()) else {
        return Ok(None);
    };
    let token = value
        .strip_prefix("Bearer ")
        .ok_or_else(|| anyhow::anyhow!("invalid authorization"))?;
    let keys = auth
        .0
        .agent
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("native auth disabled"))?;
    let mut validation = Validation::new(Algorithm::RS256);
    validation.set_issuer(&[&auth.0.origin]);
    validation.set_audience(&[&keys.audience]);
    validation.leeway = 5;
    let c = decode::<Claims>(token, &keys.verifying, &validation)?.claims;
    anyhow::ensure!(
        c.scope.split_whitespace().any(|s| s == "recruitment:api"),
        "scope missing"
    );
    let id: super::UserId = c.sub.parse().map_err(anyhow::Error::msg)?;
    let user = if let Some(hash) = c.sid.strip_prefix("browser:") {
        let user = store::session(&auth.0.pool, hash)
            .await?
            .ok_or_else(|| anyhow::anyhow!("session expired"))?;
        anyhow::ensure!(
            user.id == id && approved(auth, &user),
            "session identity mismatch"
        );
        user
    } else {
        let sid = Uuid::parse_str(&c.sid)?;
        let provider:String=sqlx::query_scalar("SELECT provider_id FROM auth_agent_grants WHERE id=$1 AND user_id=$2 AND NOT revoked AND expires_at>now()").bind(sid).bind(id).fetch_one(&auth.0.pool).await?;
        profile(auth, id, provider, &auth.0.pool).await?
    };
    let scopes: Vec<_> = c.scope.split_whitespace().collect();
    Ok(Some((
        user,
        super::AssetAccess {
            prefixes: c.assets,
            can_query: scopes.contains(&"assets:read") && scopes.contains(&"assets:invoke"),
        },
    )))
}

/// Server-to-server delegation retains the caller's session/grant and asset scope.
/// Registration credentials stay on the server and are never returned to browsers.
pub async fn semantics_token(
    auth: &Auth,
    headers: &HeaderMap,
    registration_path: Option<&str>,
) -> anyhow::Result<String> {
    let claims = semantics_claims(auth, headers, registration_path).await?;
    let keys = auth
        .0
        .agent
        .as_ref()
        .expect("Semantics claims require signing keys");
    encode(&Header::new(Algorithm::RS256), &claims, &keys.signing).map_err(Into::into)
}

pub async fn semantics_principal(
    auth: &Auth,
    headers: &HeaderMap,
    registration_path: Option<&str>,
) -> anyhow::Result<semantics_service::Principal> {
    let claims = semantics_claims(auth, headers, registration_path).await?;
    Ok(semantics_service::Principal {
        sub: claims.sub,
        iss: claims.iss,
        aud: json!(claims.aud),
        exp: claims.exp,
        scope: claims.scope,
        assets: claims.assets,
    })
}

async fn semantics_claims(
    auth: &Auth,
    headers: &HeaderMap,
    registration_path: Option<&str>,
) -> anyhow::Result<Claims> {
    let keys = auth
        .0
        .agent
        .as_ref()
        .ok_or_else(|| anyhow::anyhow!("semantic authorization is not configured"))?;
    let time = now();
    let mut claims = if let Some(token) = headers
        .get("Authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
    {
        authenticate_context(auth, headers)
            .await?
            .ok_or_else(|| anyhow::anyhow!("identity missing"))?;
        let mut validation = Validation::new(Algorithm::RS256);
        validation.set_issuer(&[&auth.0.origin]);
        validation.set_audience(&[&keys.audience]);
        let mut claims = decode::<Claims>(token, &keys.verifying, &validation)?.claims;
        claims.exp = claims.exp.min(time + 60);
        claims
    } else {
        let user = current_user(auth, headers)
            .await?
            .ok_or_else(|| anyhow::anyhow!("session missing"))?;
        let cookie = super::api::cookie(headers, auth.session_cookie())
            .ok_or_else(|| anyhow::anyhow!("session missing"))?;
        Claims {
            sub: user.id.to_string(),
            iss: auth.0.origin.clone(),
            aud: vec![],
            iat: time,
            exp: time + 60,
            sid: format!("browser:{}", oidc::hash(cookie)),
            scope: "assets:read assets:invoke recruitment:api".into(),
            assets: vec!["recruitment".into(), super::personal_prefix(user.id)],
        }
    };
    claims.aud = vec![keys.audience.clone(), keys.semantics_audience.clone()];
    claims.iat = time;
    if let Some(path) = registration_path {
        let prefix = format!("users/{}", claims.sub);
        anyhow::ensure!(
            super::AssetAccess {
                prefixes: claims.assets.clone(),
                can_query: true
            }
            .permits(&[path.to_owned()])
                && path.starts_with(&(prefix.clone() + "/")),
            "personal asset scope missing"
        );
        claims.assets = vec![path.to_owned()];
        claims.scope = "assets:read assets:invoke assets:register recruitment:api".into();
    }
    Ok(claims)
}
pub async fn me(State(auth): State<Option<Auth>>, headers: HeaderMap) -> Response {
    let Some(auth) = auth else {
        return error(StatusCode::UNAUTHORIZED, "Authentication required.");
    };
    match authenticate(&auth, &headers).await {
        Ok(Some(user)) => Json(json!({"active":true,"userId":user.id})).into_response(),
        _ => error(StatusCode::UNAUTHORIZED, "Authentication required."),
    }
}

#[cfg(test)]
mod browser_tests {
    use super::*;
    #[test]
    fn browser_callback_is_fixed_to_configured_origin_and_native_callbacks_stay_loopback_only() {
        assert_eq!(
            semantics_callback("https://semantics.example")
                .unwrap()
                .as_str(),
            "https://semantics.example/ui/auth/callback"
        );
        for value in [
            "https://semantics.example/other",
            "https://evil@semantics.example",
            "https://semantics.example?redirect=evil",
            "http://semantics.example",
        ] {
            assert!(semantics_callback(value).is_err());
        }
        assert!(valid_callback("http://127.0.0.1:4184/api/auth/callback"));
        assert!(!valid_callback(
            "https://semantics.example/ui/auth/callback"
        ));
        assert!(valid_proof(&"a".repeat(43), &"b".repeat(43)));
        assert!(!valid_proof(&"a".repeat(42), &"b".repeat(43)));
        assert!(!valid_proof(&"a".repeat(43), &"/".repeat(43)));
    }
}
