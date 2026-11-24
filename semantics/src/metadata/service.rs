//! Each YAML contains both its semantic contract and invocation declaration.
use super::model::{Asset, Catalog};
use crate::{auth::Principal, http::Error};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
};
pub fn valid_path(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 240
        && value.split('/').all(|p| {
            !p.is_empty()
                && p != "."
                && p != ".."
                && p.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
        })
}
fn files(root: &Path, result: &mut Vec<PathBuf>) -> anyhow::Result<()> {
    for entry in std::fs::read_dir(root)? {
        let entry = entry?;
        let kind = entry.file_type()?;
        anyhow::ensure!(!kind.is_symlink(), "Asset symlinks are not allowed");
        if kind.is_dir() {
            files(&entry.path(), result)?
        } else if entry.path().extension().is_some_and(|s| s == "yaml") {
            result.push(entry.path())
        }
    }
    Ok(())
}
impl Catalog {
    pub fn load(root: &Path) -> anyhow::Result<Self> {
        let mut list = Vec::new();
        files(root, &mut list)?;
        list.sort();
        let sources = list
            .into_iter()
            .map(|file| {
                let path = file
                    .strip_prefix(root)?
                    .with_extension("")
                    .to_string_lossy()
                    .replace('\\', "/");
                Ok((path, std::fs::read_to_string(file)?))
            })
            .collect::<anyhow::Result<Vec<_>>>()?;
        Self::from_sources(sources)
    }
    pub fn from_sources(mut sources: Vec<(String, String)>) -> anyhow::Result<Self> {
        sources.sort_by(|a, b| a.0.cmp(&b.0));
        let mut assets = BTreeMap::new();
        let mut hash = Sha256::new();
        for (path, source) in sources {
            anyhow::ensure!(valid_path(&path), "Invalid asset path {path}");
            let bytes = source.as_bytes();
            let mut document: Value = serde_yaml::from_slice(bytes)?;
            anyhow::ensure!(document.is_object(), "Asset {path} must be a mapping");
            anyhow::ensure!(
                document.get("asset_path").is_none(),
                "Asset identity belongs to its path: {path}"
            );
            let kind = document["type"].as_str().unwrap_or("");
            anyhow::ensure!(
                ["page", "function", "table"].contains(&kind),
                "Unsupported asset type: {path}"
            );
            anyhow::ensure!(
                document["invocation"].is_object(),
                "Invocation declaration missing in metadata: {path}"
            );
            if kind == "page" && document["schema_version"] == 4 {
                super::page::validate_business_page(&document)?;
            }
            if kind == "page" && document["schema_version"] == 3 {
                super::page::validate_document(&document)?;
            }
            if kind == "page" && ![json!(3), json!(4)].contains(&document["schema_version"]) {
                let views = document["views"]
                    .as_array()
                    .ok_or_else(|| anyhow::anyhow!("Page views must be an array"))?;
                let default = document["default_view"]
                    .as_str()
                    .ok_or_else(|| anyhow::anyhow!("Page default view required"))?;
                anyhow::ensure!(
                    views.iter().any(|v| v["view"] == default),
                    "Default view missing: {path}"
                );
                let mut names = std::collections::HashSet::new();
                for v in views {
                    let name = v["view"]
                        .as_str()
                        .ok_or_else(|| anyhow::anyhow!("View name missing"))?;
                    anyhow::ensure!(names.insert(name), "Duplicate view");
                    if document["schema_version"] == 2 {
                        super::page::validate(v)?;
                    } else {
                        jsonschema::validator_for(&v["params"])?;
                    }
                }
            }
            if let Some(policy) = document.get("row_sql").filter(|value| !value.is_null()) {
                anyhow::ensure!(kind == "table", "Permission CTE requires a table: {path}");
                let sql = policy
                    .as_str()
                    .ok_or_else(|| anyhow::anyhow!("Invalid permission CTE: {path}"))?;
                let columns = document["columns"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .filter_map(|column| column["name"].as_str().map(str::to_owned))
                    .collect::<Vec<_>>();
                semantic_query::RowScope::parse(sql, &columns).map_err(|error| {
                    anyhow::anyhow!("Invalid permission CTE for {path}: {error}")
                })?;
            }
            if kind == "function" {
                jsonschema::validator_for(&document["inputSchema"])?;
            }
            hash.update(path.as_bytes());
            hash.update(bytes);
            document["asset_path"] = json!(path);
            assets.insert(
                path.clone(),
                Asset {
                    asset_path: path,
                    document,
                    source,
                },
            );
        }
        // Page indexes reference independently stored tab metadata. Verify both directions before activation.
        for (path, asset) in &assets {
            if let Some(parent) = asset.document["page"].as_str() {
                let owner = assets
                    .get(parent)
                    .ok_or_else(|| anyhow::anyhow!("Missing page {parent}"))?;
                anyhow::ensure!(
                    owner.document["views"]
                        .as_array()
                        .is_some_and(|views| views
                            .iter()
                            .any(|view| view["asset"] == *path
                                && view["view"] == asset.document["view"])),
                    "Tab not declared by its page"
                );
            }
            for view in asset.document["views"].as_array().into_iter().flatten() {
                if let Some(reference) = view["asset"].as_str() {
                    let target = assets
                        .get(reference)
                        .ok_or_else(|| anyhow::anyhow!("Missing tab {reference}"))?;
                    anyhow::ensure!(
                        target.document["page"] == *path && target.document["view"] == view["view"],
                        "Inconsistent tab reference"
                    );
                }
            }
        }
        anyhow::ensure!(!assets.is_empty(), "No semantic assets found");
        Ok(Self {
            assets,
            revision: format!("{:x}", hash.finalize()),
        })
    }
    pub fn get(&self, path: &str, p: &Principal) -> Result<&Asset, Error> {
        let asset = self
            .assets
            .get(path)
            .or_else(|| {
                self.assets.values().find(|asset| {
                    asset.document["legacy_paths"]
                        .as_array()
                        .is_some_and(|paths| paths.iter().any(|v| v.as_str() == Some(path)))
                })
            })
            .ok_or_else(Error::missing)?;
        if !p.can_read(&asset.asset_path) {
            return Err(Error::missing());
        }
        Ok(asset)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_paths_keep_canonical_permissions_and_do_not_duplicate_discovery() {
        let catalog=Catalog::from_sources(vec![("users/alice/tables/metrics".into(),r#"{"type":"table","columns":[],"invocation":{"kind":"sql","schema":"u_alice","table":"metrics"},"legacy_paths":["users/legacy-id/tables/metrics"]}"#.into())]).unwrap();
        let mut principal = Principal {
            sub: "alice".into(),
            iss: "test".into(),
            aud: json!("test"),
            exp: 9999999999,
            scope: "assets:read assets:invoke".into(),
            assets: vec!["users/alice".into()],
        };
        assert_eq!(
            catalog
                .get("users/legacy-id/tables/metrics", &principal)
                .unwrap()
                .asset_path,
            "users/alice/tables/metrics"
        );
        assert_eq!(catalog.assets.len(), 1);
        principal.sub = "other".into();
        principal.assets = vec!["users".into()];
        assert!(
            catalog
                .get("users/legacy-id/tables/metrics", &principal)
                .is_err()
        );
    }
    #[test]
    fn one_metadata_file_defines_identity_contract_and_invocation() {
        let root = std::env::temp_dir().join(format!(
            "semantics-single-source-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(root.join("example")).unwrap();
        let file = root.join("example/jobs.yaml");
        let mut document = json!({"type":"function","display_name":"List jobs","inputSchema":{"type":"object","properties":{}},"invocation":{"kind":"http","target":"app","method":"GET","path":"/jobs"}});
        std::fs::write(&file, document.to_string()).unwrap();
        let catalog = Catalog::load(&root).unwrap();
        assert_eq!(catalog.assets.len(), 1);
        assert_eq!(
            catalog.assets["example/jobs"].document["invocation"]["path"],
            "/jobs"
        );
        document.as_object_mut().unwrap().remove("invocation");
        std::fs::write(&file, document.to_string()).unwrap();
        assert!(Catalog::load(&root).is_err());
        std::fs::remove_dir_all(root).unwrap();
    }
}
