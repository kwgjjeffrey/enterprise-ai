//! Materialize invocation declarations from metadata using deployment target origins.
use crate::metadata::Catalog;
use serde_json::Value;
use std::collections::BTreeMap;
pub fn extract(
    catalog: &Catalog,
    targets: &BTreeMap<String, String>,
) -> anyhow::Result<BTreeMap<String, Value>> {
    let mut definitions = BTreeMap::new();
    for a in catalog.assets.values() {
        let b = &a.document["invocation"];
        let expected = match a.document["type"].as_str() {
            Some("page") => "page",
            Some("function") => "http",
            _ => "sql",
        };
        anyhow::ensure!(
            b["kind"] == expected,
            "Invocation type mismatch for {}",
            a.asset_path
        );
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
            if let Some(views) = b["views"].as_object() {
                for (name, view) in views {
                    anyhow::ensure!(
                        a.document["views"]
                            .as_array()
                            .is_some_and(|items| items.iter().any(|item| item["view"] == *name)),
                        "Unknown invocation view"
                    );
                    let route = view["route"]
                        .as_str()
                        .ok_or_else(|| anyhow::anyhow!("Missing view route"))?;
                    anyhow::ensure!(
                        route.starts_with('/')
                            && !route.starts_with("//")
                            && !route.contains(['?', '#'])
                            && base.join(route)?.origin() == base.origin(),
                        "Invalid view route"
                    );
                    anyhow::ensure!(
                        view["navigation"].is_null()
                            || view["navigation"]
                                .as_object()
                                .is_some_and(|query| query.values().all(|value| value.is_string())),
                        "Invalid view navigation"
                    );
                }
            }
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
        let mut definition = b.clone();
        definition["origin"] = serde_json::json!(base.origin().ascii_serialization());
        definitions.insert(a.asset_path.clone(), definition);
    }
    Ok(definitions)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn catalog() -> Catalog {
        Catalog::load(&std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../semantic-assets"))
            .unwrap()
    }
    #[test]
    fn mappings_come_only_from_the_asset_metadata() {
        let mut metadata = catalog();
        metadata
            .assets
            .get_mut("recruitment/api/jobs/list")
            .unwrap()
            .document["invocation"]["path"] = serde_json::json!("/api/jobs/v2");
        let mappings = extract(
            &metadata,
            &BTreeMap::from([("recruitment".into(), "https://api.example".into())]),
        )
        .unwrap();
        assert_eq!(mappings.len(), metadata.assets.len());
        assert_eq!(
            mappings["recruitment/api/jobs/list"]["path"],
            "/api/jobs/v2"
        );
        assert_eq!(
            mappings["recruitment/api/jobs/list"]["origin"],
            "https://api.example"
        );
        assert!(
            metadata.assets["recruitment/api/jobs/list"].document["invocation"]
                .get("origin")
                .is_none()
        );
    }
    #[test]
    fn invalid_or_cross_origin_declarations_fail_before_publication() {
        let targets = BTreeMap::from([("recruitment".into(), "https://api.example".into())]);
        let mut metadata = catalog();
        metadata
            .assets
            .get_mut("recruitment/jobs")
            .unwrap()
            .document["invocation"]["route"] = serde_json::json!("//foreign.example/jobs");
        assert!(extract(&metadata, &targets).is_err());
        let mut metadata = catalog();
        metadata
            .assets
            .get_mut("recruitment/jobs")
            .unwrap()
            .document["invocation"]["kind"] = serde_json::json!("http");
        assert!(extract(&metadata, &targets).is_err());
        assert!(extract(&catalog(), &BTreeMap::new()).is_err());
    }
}
