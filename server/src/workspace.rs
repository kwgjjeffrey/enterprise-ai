//! The launcher and discovery API share one domain registry. A launch link is
//! never authority to open a page. Its own access check still runs each time.
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::{Extension, Json, Router, extract::State, http::HeaderMap, routing::get};
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;

#[derive(Serialize, Deserialize, Clone)]
struct Application {
    id: String,
    name: String,
    home: String,
    asset: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct Domain {
    id: String,
    name: String,
    applications: Vec<Application>,
}

static CATALOG: LazyLock<Vec<Domain>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../config/applications.json"))
        .expect("valid application registry")
});

pub fn routes(state: Assets) -> Router {
    Router::new()
        .route("/workspace/apps", get(applications))
        .with_state(state)
}

async fn applications(
    State(assets): State<Assets>,
    Extension(actor): Extension<UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let mut domains = Vec::new();
    for domain in CATALOG.iter() {
        let mut allowed = Vec::new();
        for app in &domain.applications {
            if access.permits(std::slice::from_ref(&app.asset))
                && assets
                    .check_access(&headers, "PAGE", &app.home, Some((actor, &access)))
                    .await?
            {
                allowed.push(app.clone());
            }
        }
        if !allowed.is_empty() {
            domains.push(Domain {
                applications: allowed,
                ..domain.clone()
            });
        }
    }
    Ok(Json(serde_json::json!({"domains":domains})))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unique_homes_and_ids() {
        let mut ids = std::collections::HashSet::new();
        let mut routes = std::collections::HashSet::new();
        for group in CATALOG.iter() {
            assert!(!group.applications.is_empty());
            for app in &group.applications {
                assert!(ids.insert(&app.id) && routes.insert(&app.home));
                assert!(app.home.starts_with('/') && !app.home.starts_with("//"));
                assert!(app.asset.starts_with("recruitment/"));
            }
        }
    }
}
