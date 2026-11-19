use super::{Auth, config::Provider};
use anyhow::{Context, Result, ensure};
use base64::{Engine as _, engine::general_purpose::URL_SAFE_NO_PAD};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, decode, decode_header, jwk::JwkSet};
use ring::rand::{SecureRandom, SystemRandom};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use url::Url;

#[derive(Deserialize)]
struct Tokens {
    id_token: String,
}

#[derive(Deserialize)]
pub struct Identity {
    pub sub: String,
    pub email: String,
    pub email_verified: bool,
    pub name: Option<String>,
    picture: Option<String>,
    nonce: String,
    azp: Option<String>,
    #[serde(flatten)]
    claims: std::collections::HashMap<String, serde_json::Value>,
}

impl Identity {
    pub fn user_id_seed(&self, provider: &Provider) -> anyhow::Result<&str> {
        if let Some(claim) = provider.user_id_claim.as_deref() {
            return match claim {
                "sub" => Some(self.sub.as_str()),
                "email" => Some(self.email.as_str()),
                _ => self.claims.get(claim).and_then(|v| v.as_str()),
            }
            .filter(|v| !v.trim().is_empty())
            .context("Configured SSO account claim is absent or empty");
        }
        Ok(self.email.split('@').next().unwrap_or(&self.email))
    }

    pub fn avatar_url(&self) -> Option<Url> {
        let url = Url::parse(self.picture.as_deref()?).ok()?;
        (url.scheme() == "https" && url.username().is_empty() && url.password().is_none())
            .then_some(url)
    }
}

pub fn random() -> Result<String> {
    let mut bytes = [0; 32];
    SystemRandom::new()
        .fill(&mut bytes)
        .map_err(|_| anyhow::anyhow!("OS random source failed"))?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}

pub fn hash(value: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(value.as_bytes()))
}

pub fn authorize(
    auth: &Auth,
    provider: &Provider,
    state: &str,
    nonce: &str,
    verifier: &str,
) -> Url {
    let mut url = provider.authorization_endpoint.clone();
    url.query_pairs_mut().extend_pairs([
        ("client_id", provider.client_id.as_str()),
        ("redirect_uri", auth.callback(provider).as_str()),
        ("response_type", "code"),
        ("scope", "openid email profile"),
        ("state", state),
        ("nonce", nonce),
        ("code_challenge", hash(verifier).as_str()),
        ("code_challenge_method", "S256"),
    ]);
    url
}

pub async fn exchange(
    auth: &Auth,
    provider: &Provider,
    code: &str,
    verifier: &str,
    nonce: &str,
) -> Result<Identity> {
    let token_request = auth.0.client.post(provider.token_endpoint.clone()).form(&[
        ("code", code),
        ("client_id", provider.client_id.as_str()),
        ("client_secret", provider.client_secret.as_str()),
        ("redirect_uri", auth.callback(provider).as_str()),
        ("grant_type", "authorization_code"),
        ("code_verifier", verifier),
    ]);
    let response = relay_auth(token_request, provider)
        .send()
        .await
        .context("connect to OIDC token endpoint")?;
    ensure!(
        response.status().is_success(),
        "OIDC token exchange failed ({})",
        response.status()
    );
    let tokens: Tokens = response.json().await.context("parse OIDC token response")?;
    let header = decode_header(&tokens.id_token).context("read OIDC token header")?;
    ensure!(
        header.alg == Algorithm::RS256,
        "unsupported OIDC signing algorithm"
    );
    let kid = header
        .kid
        .context("OIDC token is missing a signing key ID")?;
    let response = relay_auth(auth.0.client.get(provider.jwks_uri.clone()), provider)
        .send()
        .await
        .context("connect to OIDC key endpoint")?;
    ensure!(
        response.status().is_success(),
        "OIDC signing keys unavailable ({})",
        response.status()
    );
    let keys: JwkSet = response.json().await.context("parse OIDC signing keys")?;
    let key = DecodingKey::from_jwk(keys.find(&kid).context("OIDC signing key not found")?)?;
    let mut validation = Validation::new(Algorithm::RS256);
    let issuers = std::iter::once(&provider.issuer)
        .chain(&provider.issuer_aliases)
        .collect::<Vec<_>>();
    validation.set_issuer(&issuers);
    validation.set_audience(&[&provider.client_id]);
    validation.set_required_spec_claims(&["exp", "iss", "aud", "sub"]);
    validation.validate_nbf = true;
    let claims = decode::<Identity>(&tokens.id_token, &key, &validation)
        .context("validate OIDC ID token")?
        .claims;
    ensure!(
        !claims.sub.is_empty()
            && claims.nonce == nonce
            && claims
                .azp
                .as_ref()
                .is_none_or(|azp| azp == &provider.client_id),
        "OIDC token does not match the login request"
    );
    Ok(claims)
}

fn relay_auth(request: reqwest::RequestBuilder, provider: &Provider) -> reqwest::RequestBuilder {
    if let Some(secret) = &provider.relay_bearer {
        request.bearer_auth(secret)
    } else {
        request
    }
}
