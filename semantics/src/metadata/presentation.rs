//! Consumer projections describe business pages and their selected sections.
//! The authoritative document and invocation declarations remain untouched.
use super::Catalog;
use crate::auth::Principal;
use serde_json::{Value, json};

pub fn kind(document: &Value) -> &str {
    if document["page"].is_string() {
        "view"
    } else {
        document["type"].as_str().unwrap_or("")
    }
}

fn fields(document: &Value, keys: &[&str]) -> Value {
    let mut result = json!({});
    for key in keys {
        if let Some(value) = document.get(*key) {
            result[*key] = value.clone();
        }
    }
    result
}

fn header(document: &Value) -> Value {
    fields(
        document,
        &["asset_path", "type", "description", "default_view"],
    )
}

fn views(document: &Value, catalog: &Catalog, principal: &Principal) -> Value {
    Value::Array(
        document["views"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|entry| {
                let mut item = fields(entry, &["view", "description"]);
                if let Some(path) = entry["asset"].as_str() {
                    if !principal.can_read(path) {
                        return None;
                    }
                    let child = catalog.assets.get(path)?;
                    item["semantic_ref"] = json!(path);
                    item["description"] = child.document["description"].clone();
                }
                Some(item)
            })
            .collect(),
    )
}

/// Filter linked forms using the same asset grants as exact reads.
pub fn business_part(document: &Value, principal: &Principal) -> Value {
    let mut result = document.clone();
    if let Some(forms) = result.get_mut("forms").and_then(Value::as_array_mut) {
        forms.retain(|form| {
            form["asset_path"]
                .as_str()
                .is_some_and(|path| principal.can_read(path))
        });
    }
    if let Some(sections) = result.get_mut("sections").and_then(Value::as_object_mut) {
        for part in sections.values_mut() {
            *part = business_part(part, principal);
        }
    }
    result
}

pub fn summary(document: &Value, catalog: &Catalog, principal: &Principal) -> Value {
    if document["schema_version"] == 4 {
        return business_part(
            &fields(
                document,
                &[
                    "asset_path",
                    "type",
                    "description",
                    "parent",
                    "params",
                    "requires",
                    "sections",
                    "returns",
                    "actions",
                    "forms",
                ],
            ),
            principal,
        );
    }
    if let Some(parent_path) = document["page"].as_str() {
        let parent = catalog
            .assets
            .get(parent_path)
            .filter(|_| principal.can_read(parent_path))
            .map(|asset| header(&asset.document))
            .unwrap_or_else(|| json!({"asset_path":parent_path,"type":"page"}));
        return json!({"type":"view", "semantic_ref":document["asset_path"], "parent":parent,
            "view":fields(document, &["view","description","params","requires","returns","actions","rules"])});
    }
    let mut result = fields(
        document,
        &[
            "asset_path",
            "type",
            "description",
            "default_view",
            "params",
            "requires",
            "returns",
            "actions",
            "rules",
            "effect",
            "inputSchema",
            "outputSchema",
            "inputs",
            "outputs",
            "error_codes",
            "side_effects",
            "columns",
        ],
    );
    if document["views"].is_array() {
        result["views"] = views(document, catalog, principal);
    }
    result
}

pub fn entry(document: &Value, catalog: &Catalog, principal: &Principal) -> Value {
    let mut result = header(document);
    if let Some(sections) = document["sections"].as_object() {
        result["sections"] = Value::Object(
            sections
                .iter()
                .map(|(name, part)| (name.clone(), part["description"].clone()))
                .collect(),
        );
        let forms: Vec<Value> = sections
            .values()
            .flat_map(|part| part["forms"].as_array().into_iter().flatten())
            .filter(|form| {
                form["asset_path"]
                    .as_str()
                    .is_some_and(|path| principal.can_read(path))
            })
            .cloned()
            .collect();
        if !forms.is_empty() {
            result["forms"] = json!(forms);
        }
    }
    result["type"] = json!(kind(document));
    if document["page"].is_string() {
        result["semantic_ref"] = document["asset_path"].clone();
        result["parent"] = json!({"asset_path":document["page"]});
        result["view"] = document["view"].clone();
    }
    if document["views"].is_array() {
        result["views"] = views(document, catalog, principal);
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metadata::model::Asset;
    use std::collections::BTreeMap;

    #[test]
    fn business_filter_does_not_invent_absent_fields() {
        let principal = Principal {
            sub: "u".into(),
            iss: "issuer".into(),
            aud: json!("semantics"),
            exp: u64::MAX,
            scope: "assets:read".into(),
            assets: vec!["app".into()],
        };
        let page = json!({"type":"page", "returns":{"items[].name":"Name."}});
        assert_eq!(business_part(&page, &principal), page);
        let sections = json!({"sections":{"test":{"returns":{"items[].score":"Score."}}}});
        assert_eq!(business_part(&sections, &principal), sections);
    }

    #[test]
    fn catalog_and_child_views_preserve_identity_without_leaking_bindings_or_siblings() {
        let parent = json!({"asset_path":"app/profile","type":"page","description":"Candidate and applications",
            "views":[{"view":"test","asset":"app/profile/test"},{"view":"private","asset":"private/feedback"}],
            "invocation":{"route":"/internal/:id"}});
        let child = json!({"asset_path":"app/profile/test","type":"page","page":"app/profile","view":"test",
            "description":"Tests for the selected application","params":{"applicationId":{"type":"string"}},
            "returns":{"items":{"type":"array"}},"invocation":{"handler":"private-handler"}});
        let catalog = Catalog {
            assets: BTreeMap::from([
                (
                    "app/profile".into(),
                    Asset {
                        asset_path: "app/profile".into(),
                        document: parent.clone(),
                        source: String::new(),
                    },
                ),
                (
                    "app/profile/test".into(),
                    Asset {
                        asset_path: "app/profile/test".into(),
                        document: child.clone(),
                        source: String::new(),
                    },
                ),
            ]),
            revision: "test".into(),
        };
        let p = Principal {
            sub: "u".into(),
            iss: "issuer".into(),
            aud: json!("semantics"),
            exp: u64::MAX,
            scope: "assets:read".into(),
            assets: vec!["app".into()],
        };
        let index = entry(&parent, &catalog, &p);
        assert_eq!(index["views"].as_array().unwrap().len(), 1);
        assert_eq!(index["views"][0]["description"], child["description"]);
        assert_eq!(entry(&child, &catalog, &p)["type"], "view");
        let detail = summary(&child, &catalog, &p);
        assert_eq!(detail["parent"]["asset_path"], "app/profile");
        assert_eq!(detail["view"]["params"], child["params"]);
        assert!(!detail.to_string().contains("private-handler"));
        assert!(!detail.to_string().contains("private/feedback"));
        assert!(child.get("invocation").is_some());
    }
}
