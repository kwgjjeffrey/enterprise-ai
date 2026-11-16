pub mod access;
mod agent;
pub mod api;
mod config;
mod oidc;
mod store;

pub use agent::semantics_token;
pub use config::Auth;
pub use store::display_name;

pub fn personal_prefix(id: uuid::Uuid) -> String {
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
