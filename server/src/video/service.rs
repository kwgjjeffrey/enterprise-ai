use super::{
    dao,
    model::{Claims, IceServer, Role, Room, Session},
    signal::Hub,
};
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use base64::{
    Engine,
    engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD},
};
use jsonwebtoken::{Algorithm, DecodingKey, EncodingKey, Header, Validation};
use ring::{
    hmac,
    rand::{SecureRandom, SystemRandom},
};
use sqlx::PgPool;
use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use uuid::Uuid;

#[derive(Clone)]
pub struct Video(pub Arc<Settings>);
pub struct Settings {
    pub pool: PgPool,
    pub hub: Hub,
    pub origin: String,
    secret: String,
    turn_urls: Vec<String>,
    turn_secret: Option<String>,
    cloudflare_turn: Option<(String, String)>,
    client: reqwest::Client,
}

#[derive(Debug)]
pub struct Error(pub StatusCode, pub &'static str);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(serde_json::json!({"message":self.1}))).into_response()
    }
}
impl From<sqlx::Error> for Error {
    fn from(error: sqlx::Error) -> Self {
        eprintln!("ATS video database error: {error}");
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Video interview is temporarily unavailable.",
        )
    }
}
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}
impl Video {
    pub fn load(pool: PgPool) -> anyhow::Result<Self> {
        let production = std::env::var("ATS_REQUIRE_AUTH").as_deref() == Ok("1");
        let secret = match std::env::var("ATS_VIDEO_SECRET") {
            Ok(secret) if secret.len() >= 32 => secret,
            Ok(_) => anyhow::bail!("ATS_VIDEO_SECRET must contain at least 32 characters"),
            Err(_) if production => anyhow::bail!("ATS_VIDEO_SECRET is required in production"),
            Err(_) => {
                let mut bytes = [0; 32];
                SystemRandom::new()
                    .fill(&mut bytes)
                    .map_err(|_| anyhow::anyhow!("Secure randomness unavailable"))?;
                URL_SAFE_NO_PAD.encode(bytes)
            }
        };
        let origin =
            std::env::var("ATS_VIDEO_ORIGIN").unwrap_or_else(|_| "http://127.0.0.1:4183".into());
        let parsed = url::Url::parse(&origin)?;
        anyhow::ensure!(
            parsed.origin().ascii_serialization() == origin,
            "ATS_VIDEO_ORIGIN must be an origin without a path"
        );
        anyhow::ensure!(
            !production || parsed.scheme() == "https",
            "Video production origin must use HTTPS"
        );
        let turn_urls: Vec<String> = serde_json::from_str(
            &std::env::var("ATS_VIDEO_TURN_URLS").unwrap_or_else(|_| "[]".into()),
        )?;
        anyhow::ensure!(
            turn_urls
                .iter()
                .all(|u| u.starts_with("turn:") || u.starts_with("turns:")),
            "Invalid TURN URL"
        );
        let turn_secret = std::env::var("ATS_VIDEO_TURN_SECRET")
            .ok()
            .filter(|s| s.len() >= 32);
        let cloudflare_turn = match (
            std::env::var("ATS_VIDEO_CF_TURN_KEY_ID"),
            std::env::var("ATS_VIDEO_CF_TURN_API_TOKEN"),
        ) {
            (Ok(id), Ok(token))
                if id.len() == 32
                    && id.bytes().all(|b| b.is_ascii_hexdigit())
                    && !token.is_empty() =>
            {
                Some((id, token))
            }
            (Err(_), Err(_)) => None,
            _ => anyhow::bail!("Set a valid Cloudflare TURN key ID and API token together"),
        };
        anyhow::ensure!(
            turn_urls.is_empty() || turn_secret.is_some(),
            "TURN URLs require ATS_VIDEO_TURN_SECRET (at least 32 characters)"
        );
        anyhow::ensure!(
            !production
                || !turn_urls.is_empty()
                || cloudflare_turn.is_some()
                || std::env::var("ATS_VIDEO_ALLOW_DIRECT_ONLY").as_deref() == Ok("1"),
            "Production video requires TURN configuration"
        );
        Ok(Self(Arc::new(Settings {
            pool,
            hub: Hub::default(),
            origin,
            secret,
            turn_urls,
            turn_secret,
            cloudflare_turn,
            client: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(8))
                .build()?,
        })))
    }
    pub fn sign(&self, room: Uuid, role: Role, purpose: &str, exp: u64) -> Result<String, Error> {
        jsonwebtoken::encode(
            &Header::new(Algorithm::HS256),
            &Claims {
                room,
                role,
                purpose: purpose.into(),
                exp,
                aud: "ats-video".into(),
            },
            &EncodingKey::from_secret(self.0.secret.as_bytes()),
        )
        .map_err(|_| {
            Error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Unable to prepare video access.",
            )
        })
    }
    pub fn verify(&self, token: &str, room: Uuid, purpose: &str) -> Result<Claims, Error> {
        let mut validation = Validation::new(Algorithm::HS256);
        validation.set_audience(&["ats-video"]);
        validation.leeway = 0;
        let claims = jsonwebtoken::decode::<Claims>(
            token,
            &DecodingKey::from_secret(self.0.secret.as_bytes()),
            &validation,
        )
        .map_err(|_| {
            Error(
                StatusCode::UNAUTHORIZED,
                "This interview link is invalid or expired.",
            )
        })?
        .claims;
        if claims.room != room || claims.purpose != purpose {
            return Err(Error(
                StatusCode::UNAUTHORIZED,
                "This interview link is invalid or expired.",
            ));
        }
        Ok(claims)
    }
    pub async fn active(&self, room: Uuid) -> Result<Room, Error> {
        dao::active(&self.0.pool, room).await?.ok_or(Error(
            StatusCode::NOT_FOUND,
            "This interview is unavailable. It may have been cancelled or completed.",
        ))
    }
    pub async fn session(&self, room: Room, role: Role) -> Result<Session, Error> {
        let expiry = now() + 4 * 3600;
        let mut ice_servers = vec![];
        if let Some(secret) = &self.0.turn_secret {
            let username = format!("{}:{}", expiry, room.id);
            let credential = STANDARD.encode(hmac::sign(
                &hmac::Key::new(hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret.as_bytes()),
                username.as_bytes(),
            ));
            ice_servers.push(IceServer {
                urls: self.0.turn_urls.clone(),
                username: Some(username),
                credential: Some(credential),
            });
            let stun_urls = self
                .0
                .turn_urls
                .iter()
                .filter_map(|u| u.strip_prefix("turn:"))
                .map(|u| format!("stun:{}", u.split('?').next().unwrap_or(u)))
                .take(1)
                .collect::<Vec<_>>();
            if !stun_urls.is_empty() {
                ice_servers.push(IceServer {
                    urls: stun_urls,
                    username: None,
                    credential: None,
                });
            }
        }
        if let Some((id, token)) = &self.0.cloudflare_turn {
            #[derive(serde::Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Credentials {
                ice_servers: Vec<IceServer>,
            }
            let unavailable = || {
                Error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "Unable to prepare a reliable video connection. Please try again shortly.",
                )
            };
            let response=self.0.client.post(format!("https://rtc.live.cloudflare.com/v1/turn/keys/{id}/credentials/generate-ice-servers"))
                .bearer_auth(token).json(&serde_json::json!({"ttl":4*3600})).send().await.map_err(|_|unavailable())?;
            if !response.status().is_success() {
                eprintln!("ATS TURN credential service returned {}", response.status());
                return Err(unavailable());
            }
            let credentials = response
                .json::<Credentials>()
                .await
                .map_err(|_| unavailable())?;
            if credentials.ice_servers.is_empty() {
                return Err(unavailable());
            }
            ice_servers.extend(credentials.ice_servers);
        }
        if ice_servers.is_empty() {
            ice_servers.push(IceServer {
                urls: vec!["stun:stun.cloudflare.com:3478".into()],
                username: None,
                credential: None,
            });
        }
        let invite = if role == Role::Interviewer {
            let ends = room.ends_at.unwrap_or(room.scheduled_at).max(0) as u64 / 1000;
            Some(
                self.sign(
                    room.id,
                    Role::Candidate,
                    "invite",
                    ends.saturating_add(86400)
                        .max(now() + 86400)
                        .min(now() + 90 * 86400),
                )?,
            )
        } else {
            None
        };
        Ok(Session {
            id: room.id,
            title: room.title,
            interviewer: room.interviewer,
            scheduled_at: room.scheduled_at,
            role,
            signal_token: self.sign(room.id, role, "signal", expiry)?,
            relay_available: ice_servers.iter().any(|s| {
                s.urls
                    .iter()
                    .any(|u| u.starts_with("turn:") || u.starts_with("turns:"))
            }),
            ice_servers,
            invite,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn video() -> Video {
        Video(Arc::new(Settings {
            pool: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgresql://localhost/unused")
                .unwrap(),
            hub: Hub::default(),
            origin: "https://example.com".into(),
            secret: "test-secret-with-more-than-thirty-two-characters".into(),
            turn_urls: vec![],
            turn_secret: None,
            cloudflare_turn: None,
            client: reqwest::Client::new(),
        }))
    }
    #[tokio::test]
    async fn grants_are_scoped_to_room_purpose_and_expiry() {
        let video = video();
        let room = Uuid::from_u128(1);
        let token = video
            .sign(room, Role::Candidate, "invite", now() + 60)
            .unwrap();
        assert_eq!(
            video.verify(&token, room, "invite").unwrap().role,
            Role::Candidate
        );
        assert!(video.verify(&token, Uuid::from_u128(2), "invite").is_err());
        assert!(video.verify(&token, room, "signal").is_err());
        let expired = video
            .sign(room, Role::Candidate, "invite", now() - 1)
            .unwrap();
        assert!(video.verify(&expired, room, "invite").is_err());
        assert!(video.verify(&(token + "x"), room, "invite").is_err());
    }
}
