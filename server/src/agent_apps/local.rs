//! Browser-to-device handoff only. Neither local queries nor results are sent
//! here. The authenticated browser and native grant must name the same account.
use super::{
    dao,
    model::{digest, invalid},
};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::{
    Extension, Json, Router,
    extract::State,
    http::{HeaderMap, header},
    routing::post,
};
use serde::Deserialize;
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Page {
    asset_path: String,
    build_id: Uuid,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Exchange {
    ticket: String,
}
struct Grant {
    expires: Instant,
    user: UserId,
    page: Page,
    release: Uuid,
}

#[derive(Default, Clone)]
struct Tickets(Arc<Mutex<HashMap<String, Grant>>>);
impl Tickets {
    fn issue(&self, user: UserId, page: Page, release: Uuid) -> Result<String, ApiError> {
        let mut table = self
            .0
            .lock()
            .map_err(|_| ApiError::Unavailable("Local session unavailable."))?;
        let now = Instant::now();
        table.retain(|_, grant| grant.expires > now);
        if table.len() >= 4096 || table.values().filter(|g| g.user == user).count() >= 64 {
            return Err(ApiError::Unavailable(
                "Wait a moment before opening another local session.",
            ));
        }
        let ticket = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
        table.insert(
            digest(ticket.as_bytes()),
            Grant {
                user,
                page,
                release,
                expires: now + Duration::from_secs(45),
            },
        );
        Ok(ticket)
    }

    fn take(&self, user: UserId, ticket: &str) -> Result<Grant, ApiError> {
        if ticket.len() != 64 {
            return Err(invalid("Invalid session ticket."));
        }
        self.0
            .lock()
            .map_err(|_| ApiError::Unavailable("Local session unavailable."))?
            .remove(&digest(ticket.as_bytes()))
            .filter(|g| g.user == user && g.expires > Instant::now())
            .ok_or(ApiError::Forbidden(
                "This session ticket expired or is unavailable.",
            ))
    }
}
pub(super) fn routes() -> Router<Assets> {
    Router::new()
        .route("/local-ticket", post(issue))
        .route("/local-session", post(exchange))
        .layer(Extension(Tickets::default()))
}

async fn authorized(
    s: &Assets,
    headers: &HeaderMap,
    user: UserId,
    access: &AssetAccess,
    page: &Page,
) -> Result<dao::Release, ApiError> {
    if !access.permits(std::slice::from_ref(&page.asset_path))
        || !s
            .check_access(
                headers,
                "GET",
                "/api/agent-apps/detail",
                Some((user, access)),
            )
            .await?
    {
        return Err(ApiError::Forbidden("Access to this app is unavailable."));
    }
    if dao::page(&s.pool, user, &page.asset_path).await?.id != page.build_id {
        return Err(ApiError::Conflict(
            "The page changed. Reload before continuing.",
        ));
    }
    dao::for_page(&s.pool, user, page.build_id)
        .await?
        .filter(|r| r.manifest.components.local.is_some())
        .ok_or(ApiError::NotFound(
            "This Page has no active local extension.",
        ))
}

async fn issue(
    State(s): State<Assets>,
    Extension(tickets): Extension<Tickets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(page): Json<Page>,
) -> Result<Json<Value>, ApiError> {
    if headers.contains_key(header::AUTHORIZATION) {
        return Err(ApiError::Forbidden("Open this Page in the workspace."));
    }
    let release = authorized(&s, &headers, actor, &access, &page).await?;
    let ticket = tickets.issue(actor, page, release.id)?;
    Ok(Json(json!({"userId":actor,"ticket":ticket})))
}

async fn exchange(
    State(s): State<Assets>,
    Extension(tickets): Extension<Tickets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(input): Json<Exchange>,
) -> Result<Json<Value>, ApiError> {
    if !headers.contains_key(header::AUTHORIZATION) {
        return Err(ApiError::Forbidden("Connect the shared daemon."));
    }
    let grant = tickets.take(actor, &input.ticket)?;
    let release = authorized(&s, &headers, actor, &access, &grant.page).await?;
    if release.id != grant.release {
        return Err(ApiError::Conflict("The release changed. Reload this page."));
    }
    Ok(Json(
        json!({"userId":actor,"assetPath":grant.page.asset_path,"releaseId":release.id,
        "publisher":release.owner_id,"name":release.manifest.name,"digest":release.digest}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn exchange_is_single_use_and_account_bound() {
        let tickets = Tickets::default();
        let actor: UserId = "alice".parse().unwrap();
        let other: UserId = "bob".parse().unwrap();
        let issue = || {
            tickets
                .issue(
                    actor,
                    Page {
                        asset_path: "users/alice/pages/test".into(),
                        build_id: Uuid::new_v4(),
                    },
                    Uuid::new_v4(),
                )
                .unwrap()
        };
        let first = issue();
        assert!(tickets.take(actor, &first).is_ok());
        assert!(tickets.take(actor, &first).is_err());
        assert!(tickets.take(other, &issue()).is_err());
        let expired = issue();
        tickets
            .0
            .lock()
            .unwrap()
            .get_mut(&digest(expired.as_bytes()))
            .unwrap()
            .expires = Instant::now();
        assert!(tickets.take(actor, &expired).is_err());
    }
}
