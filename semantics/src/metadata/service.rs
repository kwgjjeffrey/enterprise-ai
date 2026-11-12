//! YAML is authoritative. Files and bindings are validated before a catalog is activated.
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
                    .all(|c| c.is_ascii_alphanumeric() || b"_-".contains(&c))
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
        let mut assets = BTreeMap::new();
        let mut list = Vec::new();
        files(&root.join("metadata"), &mut list)?;
        list.sort();
        let mut hash = Sha256::new();
        for file in list {
            let path = file
                .strip_prefix(root.join("metadata"))?
                .with_extension("")
                .to_string_lossy()
                .replace('\\', "/");
            anyhow::ensure!(valid_path(&path), "Invalid asset path {path}");
            let bytes = std::fs::read(&file)?;
            let mut document: Value = serde_yaml::from_slice(&bytes)?;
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
            let binding_bytes =
                std::fs::read(root.join("invocations").join(format!("{path}.yaml")))?;
            let binding: Value = serde_yaml::from_slice(&binding_bytes)?;
            let expected = match kind {
                "page" => "page",
                "function" => "http",
                _ => "sql",
            };
            anyhow::ensure!(
                binding["kind"] == expected,
                "Binding type mismatch for {path}"
            );
            if kind == "page" {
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
                    jsonschema::validator_for(&v["params"])?;
                }
            }
            if kind == "function" {
                jsonschema::validator_for(&document["inputSchema"])?;
            }
            hash.update(path.as_bytes());
            hash.update(&bytes);
            hash.update(&binding_bytes);
            document["asset_path"] = json!(path);
            assets.insert(
                path.clone(),
                Asset {
                    asset_path: path,
                    document,
                    binding,
                },
            );
        }
        anyhow::ensure!(!assets.is_empty(), "No semantic assets found");
        Ok(Self {
            assets,
            revision: format!("{:x}", hash.finalize()),
        })
    }
    pub fn validate_targets(&self, targets: &BTreeMap<String, String>) -> anyhow::Result<()> {
        for a in self.assets.values() {
            let b = &a.binding;
            let base = targets
                .get(b["target"].as_str().unwrap_or(""))
                .ok_or_else(|| anyhow::anyhow!("Unknown target for {}", a.asset_path))?;
            let base = url::Url::parse(base)?;
            anyhow::ensure!(
                ["https", "http"].contains(&base.scheme())
                    && base.host_str().is_some()
                    && base.username().is_empty()
                    && base.password().is_none(),
                "Invalid target origin"
            );
            let field = match b["kind"].as_str() {
                Some("page") => "route",
                Some("sql") => "endpoint",
                _ => "path",
            };
            let route = b[field]
                .as_str()
                .ok_or_else(|| anyhow::anyhow!("Missing {field} for {}", a.asset_path))?;
            anyhow::ensure!(
                route.starts_with('/')
                    && !route.starts_with("//")
                    && base.join(route)?.origin() == base.origin(),
                "Binding must stay on its target origin"
            );
            if b["kind"] == "page" {
                anyhow::ensure!(
                    b["handler"].as_str().is_some_and(|h| !h.is_empty()),
                    "Page handler missing"
                );
            }
            if b["kind"] == "http" {
                anyhow::ensure!(
                    b["method"]
                        .as_str()
                        .is_some_and(
                            |m| ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD"].contains(&m)
                        ),
                    "Invalid HTTP method"
                );
            }
            if b["kind"] == "sql" {
                for name in ["source", "schema", "table"] {
                    anyhow::ensure!(
                        b[name].as_str().is_some_and(|v| !v.is_empty()),
                        "SQL binding field {name} missing"
                    );
                }
            }
        }
        Ok(())
    }
    pub fn get(&self, path: &str, p: &Principal) -> Result<&Asset, Error> {
        self.assets
            .get(path)
            .filter(|_| p.can_read(path))
            .ok_or_else(Error::missing)
    }
}
