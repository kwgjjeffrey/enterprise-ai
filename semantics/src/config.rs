use serde::Deserialize;
use std::{collections::BTreeMap, path::PathBuf};
#[derive(Deserialize)]
pub struct Config {
    pub access: Option<crate::access::Config>,
    pub listen: String,
    pub asset_dir: PathBuf,
    pub issuers: Vec<crate::auth::IssuerConfig>,
    pub targets: BTreeMap<String, String>,
    pub embedding: Option<crate::index::Embedding>,
    pub browser_auth: Option<crate::browser::AuthConfig>,
}
