//! Trust is configured per issuer. The service verifies JWTs before exposing metadata.
use axum::{
    extract::{Request, State},
    http::{HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode};
use serde::{Deserialize, Serialize};
use std::{path::PathBuf, sync::Arc};
#[derive(Deserialize)]
pub struct IssuerConfig {
    pub issuer: String,
    pub audience: String,
    pub public_key: PathBuf,
    pub asset_prefixes: Vec<String>,
    pub introspection_url: Option<String>,
}
pub struct Issuer {
    config: IssuerConfig,
    key: DecodingKey,
}
#[derive(Clone)]
pub struct Auth {
    issuers: Arc<Vec<Issuer>>,
    client: reqwest::Client,
}
#[derive(Clone, Deserialize, Serialize)]
pub struct Principal {
    pub sub: String,
    pub iss: String,
    pub aud: serde_json::Value,
    pub exp: u64,
    pub scope: String,
    pub assets: Vec<String>,
}
fn covers(prefix: &str, path: &str) -> bool {
    path == prefix
        || path
            .strip_prefix(prefix)
            .is_some_and(|r| r.starts_with('/'))
}
fn intersect_prefixes(claimed: &[String], allowed: &[String]) -> Vec<String> {
    let mut result = std::collections::BTreeSet::new();
    for claim in claimed.iter().filter(|p| crate::metadata::valid_path(p)) {
        for allow in allowed.iter().filter(|p| crate::metadata::valid_path(p)) {
            if covers(allow, claim) {
                result.insert(claim.clone());
            } else if covers(claim, allow) {
                result.insert(allow.clone());
            }
        }
    }
    result.into_iter().collect()
}
impl Principal {
    pub fn can_read(&self, path: &str) -> bool {
        if let Some(personal) = path.strip_prefix("users/")
            && personal.split('/').next() != Some(self.sub.as_str())
        {
            return false;
        }
        self.scope.split_whitespace().any(|s| s == "assets:read")
            && self.assets.iter().any(|p| covers(p, path))
    }
    pub fn can_invoke(&self, path: &str) -> bool {
        self.can_read(path) && self.scope.split_whitespace().any(|s| s == "assets:invoke")
    }
}
impl Auth {
    pub fn load(configs: Vec<IssuerConfig>) -> anyhow::Result<Self> {
        anyhow::ensure!(
            !configs.is_empty(),
            "At least one trusted issuer is required"
        );
        let mut issuers = Vec::new();
        for config in configs {
            let key = DecodingKey::from_rsa_pem(&std::fs::read(&config.public_key)?)?;
            issuers.push(Issuer { config, key });
        }
        Ok(Self {
            issuers: Arc::new(issuers),
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(5))
                .redirect(reqwest::redirect::Policy::none())
                .build()?,
        })
    }
    pub(crate) fn restrict_trusted(
        &self,
        mut p: Principal,
    ) -> Result<Principal, crate::http::Error> {
        let issuer = self
            .issuers
            .iter()
            .find(|issuer| issuer.config.issuer == p.iss)
            .ok_or_else(invalid)?;
        p.assets = intersect_prefixes(&p.assets, &issuer.config.asset_prefixes);
        Ok(p)
    }

    pub(crate) async fn verify(&self, h: &HeaderMap) -> Result<Principal, crate::http::Error> {
        let token = h
            .get("Authorization")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("Bearer "))
            .ok_or_else(invalid)?;
        for issuer in self.issuers.iter() {
            let mut v = Validation::new(Algorithm::RS256);
            v.set_issuer(&[&issuer.config.issuer]);
            v.set_audience(&[&issuer.config.audience]);
            v.leeway = 5;
            if let Ok(data) = decode::<Principal>(token, &issuer.key, &v) {
                let mut p = data.claims;
                if p.sub.is_empty() {
                    return Err(invalid());
                }
                p.assets = intersect_prefixes(&p.assets, &issuer.config.asset_prefixes);
                if let Some(url) = &issuer.config.introspection_url {
                    let unavailable = || {
                        crate::http::Error(StatusCode::SERVICE_UNAVAILABLE,"The identity verification service is unavailable. Retry without reconnecting your account.".into())
                    };
                    let response = self
                        .client
                        .get(url)
                        .bearer_auth(token)
                        .send()
                        .await
                        .map_err(|_| unavailable())?;
                    if matches!(
                        response.status(),
                        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN
                    ) {
                        return Err(invalid());
                    }
                    if !response.status().is_success() {
                        return Err(unavailable());
                    }
                    let data: serde_json::Value =
                        response.json().await.map_err(|_| unavailable())?;
                    if data["active"] != true || data["userId"].as_str() != Some(p.sub.as_str()) {
                        return Err(invalid());
                    }
                }
                return Ok(p);
            }
        }
        Err(invalid())
    }
}
fn invalid() -> crate::http::Error {
    crate::http::Error(
        StatusCode::UNAUTHORIZED,
        "A valid application access token is required.".into(),
    )
}
pub async fn require(State(auth): State<Auth>, mut request: Request, next: Next) -> Response {
    let principal = crate::invocation::sql_stage(
        request.extensions().get::<opentelemetry::Context>(),
        "ats.semantics.sql.auth",
        auth.verify(request.headers()),
    )
    .await;
    let mut response = match principal {
        Ok(p) => {
            request.extensions_mut().insert(p);
            next.run(request).await
        }
        Err(error) => error.into_response(),
    };
    response
        .headers_mut()
        .insert("cache-control", "no-store".parse().expect("header"));
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn prefixes_are_segment_bounded_and_scoped_to_both_parties() {
        assert!(!covers("recruitment", "recruitment-private/talent"));
        assert!(covers("recruitment", "recruitment/talent"));
        assert_eq!(
            intersect_prefixes(&["recruitment".into()], &["recruitment/talent".into()]),
            vec!["recruitment/talent"]
        );
        assert!(intersect_prefixes(&["private".into()], &["recruitment".into()]).is_empty());
        assert!(intersect_prefixes(&["".into()], &["recruitment".into()]).is_empty());
    }
}
