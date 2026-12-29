pub mod access;
mod agent;
pub mod api;
mod config;
mod oidc;
mod store;
mod user_id;
pub use user_id::UserId;

pub use agent::{semantics_principal, semantics_token};
pub use config::Auth;
pub use store::display_name;

pub fn personal_prefix(id: UserId) -> String {
    format!("users/{id}")
}

/// Resource boundaries from the verified credential, independent of row policies.
#[derive(Clone)]
pub struct AssetAccess {
    pub prefixes: Vec<String>,
    pub can_query: bool,
}
impl AssetAccess {
    pub fn permits(&self, paths: &[String]) -> bool {
        self.can_query
            && paths.iter().all(|path| {
                self.prefixes.iter().any(|prefix| {
                    path == prefix
                        || path
                            .strip_prefix(prefix)
                            .is_some_and(|rest| rest.starts_with('/'))
                })
            })
    }
}

/// Read historical UUID links without making current readable namespaces depend
/// on account-name resolution. New paths return immediately without a DB lookup.
pub async fn canonical_asset(
    pool: &sqlx::PgPool,
    path: &str,
) -> Result<String, crate::http::ApiError> {
    let Some(rest) = path.strip_prefix("users/") else {
        return Ok(path.into());
    };
    let Some((owner, suffix)) = rest.split_once('/') else {
        return Ok(path.into());
    };
    if uuid::Uuid::parse_str(owner).is_err() {
        return Ok(path.into());
    }
    let current: Option<String> =
        sqlx::query_scalar("SELECT user_id FROM auth_user_id_history WHERE old_id=$1")
            .bind(owner)
            .fetch_optional(pool)
            .await?;
    Ok(current
        .map(|id| format!("users/{id}/{suffix}"))
        .unwrap_or_else(|| path.into()))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn query_grants_respect_path_segments_and_required_scopes() {
        let mut access = AssetAccess {
            prefixes: vec!["recruitment/tables/jobs".into()],
            can_query: true,
        };
        assert!(access.permits(&["recruitment/tables/jobs".into()]));
        assert!(!access.permits(&["recruitment/tables/jobs_private".into()]));
        assert!(!access.permits(&["recruitment/tables/talent".into()]));
        access.can_query = false;
        assert!(!access.permits(&[]));
    }
}

pub(crate) mod trace_preview;

/// Session-bound browser sockets must satisfy the same approved-account and
/// same-origin checks as a mutating HTTP request, including on renewal.
pub(crate) async fn browser_socket(
    auth: &Auth,
    headers: &axum::http::HeaderMap,
    actor: UserId,
) -> bool {
    !headers.contains_key("authorization")
        && api::same_origin(auth, headers)
        && matches!(api::current_user(auth, headers).await, Ok(Some(user)) if user.id == actor)
}
