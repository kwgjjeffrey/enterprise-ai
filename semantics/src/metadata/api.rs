use crate::{auth::Principal, http::Error};
use axum::{
    Extension, Json,
    extract::{Query, State},
};
use serde::Deserialize;
use serde_json::{Value, json};
#[derive(Deserialize)]
pub struct ViewQuery {
    pub asset_path: String,
    #[serde(default)]
    pub show: Option<String>,
    #[serde(default)]
    pub section: Option<String>,
    #[serde(default, rename = "type")]
    pub kind: Option<String>,
}
pub async fn view(
    State(state): State<crate::AppState>,
    Extension(p): Extension<Principal>,
    Query(q): Query<ViewQuery>,
) -> Result<Json<Value>, Error> {
    let state = state.snapshot_for(&p).await?;
    let show = q.show.as_deref().unwrap_or("summary");
    if !["summary", "columns", "full"].contains(&show) {
        return Err(Error::invalid("show must be summary, columns or full"));
    }
    if q.kind
        .as_deref()
        .is_some_and(|kind| !["page", "view", "function", "table", "column"].contains(&kind))
    {
        return Err(Error::invalid("Unknown asset type"));
    }
    let (path, fragment) = q
        .asset_path
        .split_once('#')
        .map_or((q.asset_path.as_str(), None), |(a, b)| (a, Some(b)));
    if let Ok(asset) = state.catalog.get(path, &p) {
        if let Some(fragment) = fragment {
            let (field, name) = if asset.document["type"] == "page" {
                ("views", "view")
            } else {
                ("columns", "name")
            };
            let child = if field == "views" {
                if let Some(reference) = asset.document["views"]
                    .as_array()
                    .and_then(|views| views.iter().find(|view| view["view"] == fragment))
                    .and_then(|view| view["asset"].as_str())
                {
                    Some(state.catalog.get(reference, &p)?.document.clone())
                } else {
                    super::page::definition(&asset.document, fragment)
                }
            } else {
                asset.document[field]
                    .as_array()
                    .and_then(|v| v.iter().find(|v| v[name] == fragment))
                    .cloned()
            }
            .ok_or_else(Error::missing)?;
            let mut response = json!({"asset_path":path,"semantic_ref":q.asset_path,"type":if field=="views"{"view"}else{"column"},"definition":child});
            // A discovered child must be usable without fetching its whole parent just for the calling convention.
            if field == "views" && asset.document["schema_version"] == 3 {
                response["schema_version"] = json!(3);
            }
            if field == "views" && asset.document["schema_version"] == 2 {
                response["schema_version"] = json!(2);
                response["usage"] = asset.document["usage"].clone();
            }
            if show != "full" && field == "views" && child["page"].is_string() {
                return Ok(Json(super::presentation::summary(
                    &child,
                    &state.catalog,
                    &p,
                )));
            }
            return Ok(Json(response));
        }
        if let Some(section) = q.section.as_deref().filter(|_| show != "full") {
            let definition = super::page::business_definition(&asset.document, section)
                .ok_or_else(|| Error::invalid("Unknown page section"))?;
            let definition = super::presentation::business_part(&definition, &p);
            let mut result = super::presentation::summary(&asset.document, &state.catalog, &p);
            result.as_object_mut().unwrap().remove("sections");
            result["section"] = json!(section);
            for key in [
                "description",
                "params",
                "requires",
                "returns",
                "actions",
                "forms",
            ] {
                if let Some(value) = definition.get(key) {
                    result[key] = value.clone();
                } else if key != "description" {
                    result.as_object_mut().unwrap().remove(key);
                }
            }
            return Ok(Json(result));
        }
        return Ok(Json(if show == "full" {
            asset.document.clone()
        } else {
            super::presentation::summary(&asset.document, &state.catalog, &p)
        }));
    }
    let entries: Vec<Value> = state
        .catalog
        .assets
        .values()
        .filter(|a| {
            p.can_read(&a.asset_path)
                && (q.asset_path.is_empty()
                    || a.asset_path.starts_with(&(q.asset_path.clone() + "/")))
                && q.kind
                    .as_deref()
                    .is_none_or(|kind| super::presentation::kind(&a.document) == kind)
        })
        .filter(|asset| {
            !asset.document["parent"]["asset_path"]
                .as_str()
                .is_some_and(|parent| {
                    state.catalog.assets.contains_key(parent)
                        && p.can_read(parent)
                        && (q.asset_path.is_empty()
                            || parent.starts_with(&(q.asset_path.clone() + "/")))
                })
        })
        .map(|a| super::presentation::entry(&a.document, &state.catalog, &p))
        .collect();
    let directory_exists = state.catalog.assets.values().any(|asset| {
        p.can_read(&asset.asset_path) && asset.asset_path.starts_with(&(q.asset_path.clone() + "/"))
    });
    if entries.is_empty() && !q.asset_path.is_empty() && !directory_exists {
        return Err(Error::missing());
    }
    Ok(Json(
        json!({"entities":entries,"revision":state.catalog.revision}),
    ))
}

/// The metadata explorer consumes complete definitions, while Skill view uses summaries.
/// Retain the browser catalog envelope so open explorer tabs remain compatible.
pub async fn browser_view(
    state: State<crate::AppState>,
    principal: Extension<Principal>,
    Query(mut q): Query<ViewQuery>,
) -> Result<Json<Value>, Error> {
    q.show = Some("full".into());
    let Json(mut result) = view(state, principal, Query(q)).await?;
    if let Some(entries) = result
        .as_object_mut()
        .and_then(|result| result.remove("entities"))
    {
        result["assets"] = entries;
    }
    Ok(Json(result))
}

/// Read the exact YAML from the activated catalog, under the same grants as view/search.
pub async fn source(
    State(state): State<crate::AppState>,
    Extension(p): Extension<Principal>,
    Query(q): Query<ViewQuery>,
) -> Result<Json<Value>, Error> {
    let state = state.snapshot_for(&p).await?;
    let asset = state.catalog.get(&q.asset_path, &p)?;
    Ok(Json(
        json!({"asset_path":asset.asset_path,"filename":format!("{}.yaml",asset.asset_path),"source":asset.source,"revision":state.catalog.revision}),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::metadata::{Catalog, model::Asset};
    use std::{collections::BTreeMap, sync::Arc};

    fn fixture() -> (crate::AppState, Principal) {
        let catalog = Catalog {
            assets: BTreeMap::from([
                (
                    "app/visible".into(),
                    Asset {
                        asset_path: "app/visible".into(),
                        document: json!({"type":"function","asset_path":"app/visible"}),
                        source: "# Original comment\ntype: function\n".into(),
                    },
                ),
                (
                    "private/hidden".into(),
                    Asset {
                        asset_path: "private/hidden".into(),
                        document: json!({"type":"table","asset_path":"private/hidden"}),
                        source: "type: table\n".into(),
                    },
                ),
            ]),
            revision: "snapshot".into(),
        };
        let state = crate::AppState {
            access: None,
            parsed_catalogs: Default::default(),
            catalog: Arc::new(catalog),
            pool: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgres://localhost/unused")
                .unwrap(),
            embedding: None,
            targets: None,
        };
        let principal = Principal {
            sub: "reader".into(),
            iss: "issuer".into(),
            aud: json!("semantics"),
            exp: u64::MAX,
            scope: "assets:read".into(),
            assets: vec!["app".into()],
        };
        (state, principal)
    }

    #[tokio::test]
    async fn source_preserves_exact_yaml_and_never_exposes_ungranted_paths() {
        let (state, p) = fixture();
        let Json(data) = source(
            State(state.clone()),
            Extension(p.clone()),
            Query(ViewQuery {
                asset_path: "app/visible".into(),
                show: None,
                section: None,
                kind: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(data["source"], "# Original comment\ntype: function\n");
        assert_eq!(data["filename"], "app/visible.yaml");
        for path in [
            "private/hidden",
            "app",
            "../app/visible",
            "app/visible#child",
            "missing",
        ] {
            assert_eq!(
                source(
                    State(state.clone()),
                    Extension(p.clone()),
                    Query(ViewQuery {
                        asset_path: path.into(),
                        show: None,
                        section: None,
                        kind: None,
                    })
                )
                .await
                .unwrap_err()
                .0,
                axum::http::StatusCode::NOT_FOUND
            );
        }
    }

    #[tokio::test]
    async fn tree_listing_filters_resources_and_can_represent_an_empty_authorized_catalog() {
        let (state, mut p) = fixture();
        let Json(data) = view(
            State(state.clone()),
            Extension(p.clone()),
            Query(ViewQuery {
                asset_path: "".into(),
                show: None,
                section: None,
                kind: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(data["entities"].as_array().unwrap().len(), 1);
        assert_eq!(data["entities"][0]["asset_path"], "app/visible");
        p.assets.clear();
        let Json(data) = view(
            State(state),
            Extension(p),
            Query(ViewQuery {
                asset_path: "".into(),
                show: None,
                section: None,
                kind: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(data["entities"], json!([]));
    }
    #[tokio::test]
    async fn catalog_type_filter_can_return_an_empty_known_directory() {
        let (state, p) = fixture();
        let Json(data) = view(
            State(state),
            Extension(p),
            Query(ViewQuery {
                asset_path: "app".into(),
                show: None,
                section: None,
                kind: Some("page".into()),
            }),
        )
        .await
        .unwrap();
        assert_eq!(data["entities"], json!([]));
    }

    #[tokio::test]
    async fn business_section_keeps_page_identity_and_inherits_record_locators() {
        let (mut state, p) = fixture();
        let mut catalog = (*state.catalog).clone();
        catalog.assets.get_mut("app/visible").unwrap().document = json!({
            "schema_version":4,"type":"page","asset_path":"app/visible","description":"Applications",
            "params":{"id":{"type":"string","description":"Application identifier"}},"requires":["id"],
            "sections":{
                "test":{"description":"Testing","returns":{"items[].score":"Displayed test score"}},
                "offer":{"description":"Offer negotiation","returns":{"offers[].terms":"Displayed offer terms"}},
                "summary":{"returns":{"name":"Application name"}}
            },
            "invocation":{"default_section":"test"}
        });
        state.catalog = Arc::new(catalog);
        let Json(data) = view(
            State(state.clone()),
            Extension(p.clone()),
            Query(ViewQuery {
                asset_path: "app/visible".into(),
                show: None,
                kind: None,
                section: Some("test".into()),
            }),
        )
        .await
        .unwrap();
        assert_eq!(data["asset_path"], "app/visible");
        assert_eq!(data["type"], "page");
        assert_eq!(data["section"], "test");
        assert_eq!(data["description"], "Testing");
        assert_eq!(
            data["params"]["id"]["description"],
            "Application identifier"
        );
        assert_eq!(data["requires"], json!(["id"]));
        assert_eq!(data["returns"]["items[].score"], "Displayed test score");
        assert!(data.get("sections").is_none());
        assert!(data.get("invocation").is_none());
        assert!(!data.to_string().contains("Offer negotiation"));

        // Inspection is a projection; it must not rewrite the authoritative file.
        let Json(full) = view(
            State(state.clone()),
            Extension(p.clone()),
            Query(ViewQuery {
                asset_path: "app/visible".into(),
                show: Some("full".into()),
                kind: None,
                section: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(full, state.catalog.assets["app/visible"].document);
        let Json(fallback) = view(
            State(state.clone()),
            Extension(p.clone()),
            Query(ViewQuery {
                asset_path: "app/visible".into(),
                show: None,
                kind: None,
                section: Some("summary".into()),
            }),
        )
        .await
        .unwrap();
        assert_eq!(fallback["description"], "Applications");
        let error = view(
            State(state),
            Extension(p),
            Query(ViewQuery {
                asset_path: "app/visible".into(),
                show: None,
                kind: None,
                section: Some("missing".into()),
            }),
        )
        .await
        .unwrap_err();
        assert_eq!(error.0, axum::http::StatusCode::BAD_REQUEST);
    }

    #[tokio::test]
    async fn a_business_view_includes_its_parent_calling_convention() {
        let (mut state, p) = fixture();
        let mut catalog = (*state.catalog).clone();
        catalog.assets.get_mut("app/visible").unwrap().document = json!({"type":"page","schema_version":2,"usage":{"parameters":"Flat context and input keys in params; select view explicitly."},"views":[{"view":"edit","description":"Edit a candidate."}]});
        state.catalog = Arc::new(catalog);
        let Json(data) = view(
            State(state),
            Extension(p),
            Query(ViewQuery {
                asset_path: "app/visible#edit".into(),
                show: None,
                section: None,
                kind: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(data["schema_version"], 2);
        assert_eq!(data["definition"]["view"], "edit");
        assert!(
            data["usage"]["parameters"]
                .as_str()
                .unwrap()
                .contains("Flat")
        );
        assert!(data.get("invocation").is_none());
    }
}
