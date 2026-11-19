use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use sqlx::PgPool;
use std::{collections::HashMap, path::Path, sync::Arc, time::Duration};
use url::Url;

#[derive(Clone)]
pub struct Auth(pub(crate) Arc<Settings>);

pub(crate) struct Settings {
    pub pool: PgPool,
    pub client: reqwest::Client,
    pub origin: String,
    pub secure: bool,
    pub providers: HashMap<String, Provider>,
    pub agent: Option<Arc<super::agent::Keys>>,
}

#[derive(Deserialize)]
struct FileConfig {
    public_origin: Url,
    providers: Vec<Provider>,
}

#[derive(Deserialize)]
pub(crate) struct Provider {
    pub id: String,
    pub label: String,
    pub issuer: String,
    #[serde(default)]
    pub issuer_aliases: Vec<String>,
    pub authorization_endpoint: Url,
    pub token_endpoint: Url,
    pub jwks_uri: Url,
    pub client_id: String,
    pub client_secret: String,
    pub allowed_emails: Vec<String>,
    /// Verified OIDC claim used only to seed a new immutable platform ID.
    #[serde(default)]
    pub user_id_claim: Option<String>,
    // An optional egress relay is configured per provider and used only server-side.
    pub relay_bearer: Option<String>,
}

impl Auth {
    pub fn load(pool: PgPool) -> Result<Option<Self>> {
        let Some(path) = std::env::var_os("ATS_AUTH_CONFIG") else {
            ensure!(
                std::env::var("ATS_REQUIRE_AUTH").as_deref() != Ok("1"),
                "ATS_AUTH_CONFIG is required"
            );
            return Ok(None);
        };
        let config: FileConfig = serde_json::from_slice(
            &std::fs::read(Path::new(&path)).context("read ATS auth configuration")?,
        )
        .context("parse ATS auth configuration")?;
        let origin = &config.public_origin;
        let secure = origin.scheme() == "https";
        ensure!(
            std::env::var("ATS_REQUIRE_AUTH").as_deref() != Ok("1") || secure,
            "production authentication requires an HTTPS origin"
        );
        ensure!(
            valid_url(origin, true) && origin.path() == "/" && origin.query().is_none(),
            "public_origin must be an HTTPS origin or loopback for development"
        );
        let mut providers = HashMap::new();
        for mut provider in config.providers {
            ensure!(
                !provider.id.is_empty()
                    && provider.id.len() <= 32
                    && provider
                        .id
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'),
                "invalid provider id"
            );
            ensure!(
                !provider.issuer.is_empty()
                    && !provider.client_id.is_empty()
                    && !provider.client_secret.is_empty(),
                "OIDC client configuration is incomplete"
            );
            ensure!(
                [
                    &provider.authorization_endpoint,
                    &provider.token_endpoint,
                    &provider.jwks_uri
                ]
                .iter()
                .all(|url| valid_url(url, !secure)),
                "OIDC endpoints must use HTTPS"
            );
            provider.allowed_emails = provider
                .allowed_emails
                .into_iter()
                .map(|email| email.trim().to_ascii_lowercase())
                .filter(|email| !email.is_empty())
                .collect();
            ensure!(
                !provider.allowed_emails.is_empty(),
                "each OIDC provider requires approved accounts"
            );
            ensure!(
                providers.insert(provider.id.clone(), provider).is_none(),
                "duplicate OIDC provider id"
            );
        }
        ensure!(
            !providers.is_empty(),
            "at least one OIDC provider is required"
        );
        let client = reqwest::Client::builder()
            .user_agent("ATS-Recruitment/1.0")
            .timeout(Duration::from_secs(12))
            .redirect(reqwest::redirect::Policy::none())
            .build()?;
        Ok(Some(Self(Arc::new(Settings {
            pool,
            client,
            origin: origin.origin().ascii_serialization(),
            secure,
            providers,
            agent: super::agent::Keys::load(&origin.origin().ascii_serialization())?,
        }))))
    }

    pub(crate) fn callback(&self, provider: &Provider) -> String {
        format!("{}/api/auth/{}/callback", self.0.origin, provider.id)
    }

    pub(crate) fn session_cookie(&self) -> &'static str {
        if self.0.secure {
            "__Host-ats-session"
        } else {
            "ats-session"
        }
    }

    pub(crate) fn login_cookie(&self) -> &'static str {
        if self.0.secure {
            "__Host-ats-login"
        } else {
            "ats-login"
        }
    }
}

fn valid_url(url: &Url, allow_loopback: bool) -> bool {
    let loopback = allow_loopback
        && url.scheme() == "http"
        && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"));
    (url.scheme() == "https" || loopback)
        && url.host().is_some()
        && url.username().is_empty()
        && url.password().is_none()
        && url.fragment().is_none()
}
