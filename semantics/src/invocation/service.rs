//! Invocation resolves assets into explicit request descriptions; the caller owns execution.
use crate::{auth::Principal, http::Error};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::BTreeMap;
#[derive(Deserialize)]
pub struct Resolve {
    pub asset_path: String,
    pub view: Option<String>,
    #[serde(default = "object")]
    pub params: Value,
    #[serde(default = "operation")]
    pub operation: String,
}
fn object() -> Value {
    json!({})
}
fn operation() -> String {
    "apply_params".into()
}
fn scalar(value: &Value) -> Result<String, Error> {
    match value {
        Value::String(v) => Ok(v.clone()),
        Value::Number(_) | Value::Bool(_) => Ok(value.to_string()),
        _ => Err(Error::invalid(
            "Path and query parameters must be scalar values.",
        )),
    }
}
pub fn resolve_request(
    s: &crate::AppState,
    p: &Principal,
    r: Resolve,
    b: &Value,
) -> Result<Value, Error> {
    let asset = s.catalog.get(&r.asset_path, p)?;
    if !p.can_invoke(&r.asset_path) {
        return Err(Error::missing());
    }
    let base = b["origin"]
        .as_str()
        .ok_or_else(|| Error::invalid("Invocation origin missing"))?;
    if !r.params.is_object() {
        return Err(Error::invalid("Parameters must be an object."));
    }
    if b["kind"] == "page" {
        if asset.document["schema_version"] == 4 {
            return resolve_business_page(&asset.document, &r, b, base, &s.catalog.revision);
        }
        if !["get_state", "apply_params"].contains(&r.operation.as_str()) {
            return Err(Error::invalid("Unknown page operation."));
        }
        let view = r
            .view
            .as_deref()
            .or(asset.document["default_view"].as_str())
            .or(b["view"].as_str())
            .unwrap_or("");
        let definition = if let Some(reference) = asset.document["views"]
            .as_array()
            .and_then(|views| views.iter().find(|item| item["view"] == view))
            .and_then(|item| item["asset"].as_str())
        {
            if !p.can_invoke(reference) {
                return Err(Error::missing());
            }
            s.catalog.get(reference, p)?.document.clone()
        } else {
            crate::metadata::page::definition(&asset.document, view)
                .ok_or_else(|| Error::invalid("Unknown page view."))?
        };
        if r.operation != "get_state" {
            let mut schema = if asset.document["schema_version"] == 3 {
                crate::metadata::page::action_contract(&definition, r.params["action"].as_str())
            } else {
                crate::metadata::page::input_contract(&definition)
            }
            .map_err(|error| Error::invalid(error.to_string()))?;
            schema["required"] = json!([]);
            if r.params
                .as_object()
                .expect("object")
                .keys()
                .any(|key| schema["properties"].get(key).is_none())
            {
                return Err(Error::invalid("Unknown page parameter."));
            }
            let values: serde_json::Map<String, Value> = r
                .params
                .as_object()
                .expect("object")
                .iter()
                .filter(|(_, v)| !v.is_null() && v.as_str() != Some(""))
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect();
            validate(&schema, &Value::Object(values))?;
        }
        let binding = b["views"].get(view).unwrap_or(b);
        let binding = r.params["action"]
            .as_str()
            .and_then(|action| binding["actions"].get(action))
            .unwrap_or(binding);
        return Ok(
            json!({"kind":"page","asset_path":r.asset_path,"view":view,"method":r.operation,"params":r.params,"target":{"origin":base,"route":binding["route"],"navigation":binding["navigation"],"handler":b["handler"]},"revision":s.catalog.revision}),
        );
    }
    if b["kind"] != "http" {
        return Err(Error::invalid(
            "Use the SQL invocation endpoint for table assets.",
        ));
    }
    validate(&asset.document["inputSchema"], &r.params)?;
    let mut values = r.params.as_object().expect("object").clone();
    let mut path = b["path"]
        .as_str()
        .ok_or_else(|| Error::invalid("HTTP path missing"))?
        .to_owned();
    for field in b["path_params"].as_array().into_iter().flatten() {
        let name = field
            .as_str()
            .ok_or_else(|| Error::invalid("Invalid path binding"))?;
        let value = values
            .remove(name)
            .ok_or_else(|| Error::invalid(format!("Missing {name}")))?;
        path = path.replace(
            &format!("{{{name}}}"),
            &url::form_urlencoded::byte_serialize(scalar(&value)?.as_bytes()).collect::<String>(),
        );
    }
    if path.contains(['{', '}']) {
        return Err(Error::invalid("Unresolved HTTP path parameter"));
    }
    let mut url = url::Url::parse(base)
        .map_err(|_| Error::invalid("Invalid target URL"))?
        .join(&path)
        .map_err(|_| Error::invalid("Invalid invocation path"))?;
    if url.origin()
        != url::Url::parse(base)
            .map_err(|_| Error::invalid("Invalid target URL"))?
            .origin()
    {
        return Err(Error::invalid("Invocation cannot change target origin."));
    }
    for field in b["query"].as_array().into_iter().flatten() {
        let name = field
            .as_str()
            .ok_or_else(|| Error::invalid("Invalid query binding"))?;
        if let Some(value) = values.remove(name).filter(|v| !v.is_null()) {
            url.query_pairs_mut().append_pair(name, &scalar(&value)?);
        }
    }
    let method = b["method"].as_str().unwrap_or("GET");
    let body = if ["GET", "HEAD"].contains(&method) {
        if !values.is_empty() {
            return Err(Error::invalid("Some parameters have no HTTP binding."));
        }
        Value::Null
    } else {
        Value::Object(values)
    };
    Ok(
        json!({"kind":"http","asset_path":r.asset_path,"method":method,"url":url,"body":body,"revision":s.catalog.revision}),
    )
}
fn validate(schema: &Value, params: &Value) -> Result<(), Error> {
    let validator =
        jsonschema::validator_for(schema).map_err(|_| Error::invalid("Invalid asset schema"))?;
    validator
        .validate(params)
        .map_err(|e| Error::invalid(e.to_string()))
}
#[derive(Deserialize)]
pub struct SqlRequest {
    pub sql: String,
}
pub fn resolve_sql(
    s: &crate::AppState,
    p: &Principal,
    r: SqlRequest,
    bindings: &BTreeMap<String, Value>,
) -> Result<Value, Error> {
    let mut tables: semantic_query::Catalog = bindings
        .iter()
        .filter_map(|(path, binding)| {
            let asset = s.catalog.assets.get(path)?;
            if !p.can_invoke(path) || asset.document["type"] != "table" {
                return None;
            }
            Some((
                path.clone(),
                semantic_query::Table {
                    row_scope: None,
                    asset_path: Some(path.clone()),
                    schema: binding["schema"].as_str()?.into(),
                    table: binding["table"].as_str()?.into(),
                    columns: asset.document["columns"]
                        .as_array()?
                        .iter()
                        .filter_map(|c| c["name"].as_str().map(str::to_owned))
                        .collect(),
                },
            ))
        })
        .collect();
    for asset in s
        .catalog
        .assets
        .values()
        .filter(|a| p.can_invoke(&a.asset_path))
    {
        for alias in asset.document["legacy_paths"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|v| v.as_str())
        {
            if let Some(binding) = tables.get(&asset.asset_path).cloned() {
                tables.entry(alias.to_owned()).or_insert(binding);
            }
        }
    }
    let compiled = semantic_query::compile(&r.sql, &tables).map_err(Error::invalid)?;
    // A scalar SELECT can use the sole authorized SQL destination. Multiple
    // destinations remain ambiguous without an asset reference.
    let candidates: Vec<_> = if compiled.assets.is_empty() {
        tables
            .iter()
            .map(|(path, table)| table.asset_path.as_ref().unwrap_or(path).clone())
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .collect()
    } else {
        compiled.assets.clone()
    };
    let mut routes = std::collections::BTreeSet::new();
    for path in candidates {
        let binding = &bindings[&path];
        let base = url::Url::parse(
            binding["origin"]
                .as_str()
                .ok_or_else(|| Error::invalid("SQL origin missing"))?,
        )
        .map_err(|_| Error::invalid("Invalid SQL origin"))?;
        let endpoint = base
            .join(
                binding["endpoint"]
                    .as_str()
                    .ok_or_else(|| Error::invalid("SQL endpoint missing"))?,
            )
            .map_err(|_| Error::invalid("Invalid SQL endpoint"))?;
        if endpoint.origin() != base.origin() {
            return Err(Error::invalid("SQL endpoint cannot change origin"));
        }
        routes.insert((
            binding["source"].as_str().unwrap_or("").to_owned(),
            endpoint.to_string(),
        ));
    }
    if routes.len() != 1 {
        return Err(Error::invalid(
            "The query must resolve to one authorized data source.",
        ));
    }
    let (_, url) = routes.into_iter().next().unwrap();
    // Send original semantic SQL. The authenticated executor independently binds
    // its own authoritative catalog; callers cannot carry executable approvals.
    Ok(
        json!({"kind":"http","method":"POST","url":url,"body":{"query":r.sql},"assets":compiled.assets,"revision":s.catalog.revision}),
    )
}

fn resolve_business_page(
    document: &Value,
    r: &Resolve,
    b: &Value,
    origin: &str,
    revision: &str,
) -> Result<Value, Error> {
    if !["get_state", "apply_params"].contains(&r.operation.as_str()) {
        return Err(Error::invalid("Unknown page operation"));
    }
    let section = r.params["section"]
        .as_str()
        .or(b["default_section"].as_str())
        .unwrap_or("main");
    let definition = crate::metadata::page::business_definition(document, section)
        .ok_or_else(|| Error::invalid("Unknown page section"))?;
    let schema = crate::metadata::page::action_contract(&definition, r.params["action"].as_str())
        .map_err(|e| Error::invalid(e.to_string()))?;
    let values: serde_json::Map<String, Value> = r
        .params
        .as_object()
        .expect("object")
        .iter()
        .filter(|(_, v)| !v.is_null() && v.as_str() != Some(""))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect();
    validate(&schema, &Value::Object(values))?;
    let binding = b["sections"].get(section).unwrap_or(b);
    let mut params = r.params.as_object().expect("object").clone();
    params.remove("section");
    if let Some(constants) = binding["set_params"].as_object() {
        params.extend(constants.clone());
    }
    let form = binding["editor"].as_str();
    if let Some(editor) = form {
        let save = params.remove("action").as_ref().and_then(Value::as_str) == Some("save");
        params.insert("action".into(), json!(editor));
        if !save {
            params.insert("submit".into(), json!(false));
        }
    }
    Ok(
        json!({"kind":"page","asset_path":r.asset_path,"view":binding["surface"],"method":r.operation,"params":params,
   "public":{"section":if form.is_none(){json!(section)}else{Value::Null},"form":form},
   "target":{"origin":origin,"route":binding["route"],"navigation":binding["navigation"],"handler":b["handler"]},"revision":revision}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    fn principal() -> Principal {
        Principal {
            sub: "user".into(),
            iss: "https://app.example".into(),
            aud: json!("semantics"),
            exp: u64::MAX,
            scope: "assets:read assets:invoke".into(),
            assets: vec!["recruitment".into()],
        }
    }
    fn state() -> crate::AppState {
        let catalog = crate::metadata::Catalog::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../semantic-assets"),
        )
        .unwrap();
        let targets = BTreeMap::from([("recruitment".into(), "https://app.example".into())]);
        crate::invocation::extract(&catalog, &targets).unwrap();
        crate::AppState {
            access: None,
            parsed_catalogs: Default::default(),
            catalog: std::sync::Arc::new(catalog),
            pool: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgresql://localhost/unused")
                .unwrap(),
            embedding: None,
            targets: None,
        }
    }
    fn bindings(s: &crate::AppState) -> BTreeMap<String, Value> {
        crate::invocation::extract(
            &s.catalog,
            &BTreeMap::from([("recruitment".into(), "https://app.example".into())]),
        )
        .unwrap()
    }
    fn resolve_request(s: &crate::AppState, p: &Principal, r: Resolve) -> Result<Value, Error> {
        let definitions = bindings(s);
        let b = definitions.get(&r.asset_path).ok_or_else(Error::missing)?;
        super::resolve_request(s, p, r, b)
    }
    fn resolve_sql(s: &crate::AppState, p: &Principal, r: SqlRequest) -> Result<Value, Error> {
        super::resolve_sql(s, p, r, &bindings(s))
    }
    fn request(asset: &str, params: Value) -> Resolve {
        Resolve {
            asset_path: asset.into(),
            view: None,
            params,
            operation: "apply_params".into(),
        }
    }
    #[tokio::test]
    async fn explicit_page_target_is_independent_of_current_tab_state() {
        let out = resolve_request(
            &state(),
            &principal(),
            request("recruitment/jobs/list", json!({"status":"open"})),
        )
        .unwrap();
        assert_eq!(out["target"]["route"], "/recruitment/jobs");
        assert_eq!(out["target"]["handler"], "recruitment/jobs/list");
        assert_eq!(out["asset_path"], "recruitment/jobs/list");
    }
    #[tokio::test]
    async fn task_document_and_recruiting_queue_have_distinct_routes() {
        let state = state();
        for (asset, route) in [
            ("recruitment/tasks/list", "/recruitment/tasks"),
            ("recruitment/task-lists/list", "/tasks"),
            ("recruitment/task-lists/editor", "/tasks/:id"),
        ] {
            let out = resolve_request(&state, &principal(), request(asset, json!({}))).unwrap();
            assert_eq!(out["target"]["route"], route);
            assert_eq!(out["target"]["handler"], asset);
        }
    }
    #[tokio::test]
    async fn sections_and_real_form_pages_resolve_through_the_declared_binding() {
        let out = resolve_request(
            &state(),
            &principal(),
            request("recruitment/applications/detail", json!({"section":"test"})),
        )
        .unwrap();
        assert_eq!(out["view"], "test");
        assert_eq!(out["public"]["section"], "test");
        assert!(out["params"].get("section").is_none());
        let form = "recruitment/applications/detail/forms/record_evaluation";
        let draft = resolve_request(
            &state(),
            &principal(),
            request(form, json!({"outcome":"yes"})),
        )
        .unwrap();
        assert_eq!(draft["params"]["action"], "record_evaluation");
        assert_eq!(draft["params"]["submit"], false);
        let saved = resolve_request(
            &state(),
            &principal(),
            request(form, json!({"action":"save","outcome":"yes"})),
        )
        .unwrap();
        assert_ne!(saved["params"]["submit"], false);
        assert!(
            resolve_request(
                &state(),
                &principal(),
                request("recruitment/talent/detail", json!({"section":"test"}))
            )
            .is_err()
        );
        assert!(
            resolve_request(
                &state(),
                &principal(),
                request(form, json!({"action":"invented"}))
            )
            .is_err()
        );
    }
    #[tokio::test]
    async fn page_rejects_unknown_fields_and_invalid_values_but_can_clear_filters() {
        let s = state();
        let p = principal();
        assert!(
            resolve_request(
                &s,
                &p,
                request("recruitment/talent/list", json!({"company":"x"}))
            )
            .is_err()
        );
        assert!(
            resolve_request(
                &s,
                &p,
                request("recruitment/talent/list", json!({"availability":"maybe"}))
            )
            .is_err()
        );
        assert!(
            resolve_request(
                &s,
                &p,
                request("recruitment/talent/list", json!({"minExperience":-1}))
            )
            .is_err()
        );
        assert!(
            resolve_request(
                &s,
                &p,
                request(
                    "recruitment/talent/list",
                    json!({"location":null,"availability":""})
                )
            )
            .is_ok()
        );
    }
    #[tokio::test]
    async fn request_cannot_read_or_invoke_outside_authorized_assets() {
        let s = state();
        let mut p = principal();
        p.assets = vec!["recruitment/jobs/list".into()];
        assert!(resolve_request(&s, &p, request("recruitment/talent/list", json!({}))).is_err());
        p.scope = "assets:read".into();
        assert!(resolve_request(&s, &p, request("recruitment/jobs/list", json!({}))).is_err());
    }
    #[tokio::test]
    async fn function_binding_moves_only_declared_parameters_into_query_and_path() {
        let out = resolve_request(
            &state(),
            &principal(),
            request(
                "recruitment/api/talent/list",
                json!({"location":"London, UK"}),
            ),
        )
        .unwrap();
        let u = url::Url::parse(out["url"].as_str().unwrap()).unwrap();
        assert_eq!(u.path(), "/api/talent");
        assert_eq!(
            u.query_pairs().find(|(k, _)| k == "location").unwrap().1,
            "London, UK"
        );
        assert!(out["body"].is_null());
        assert!(
            resolve_request(
                &state(),
                &principal(),
                request("recruitment/api/talent/get", json!({}))
            )
            .is_err()
        );
    }
    #[tokio::test]
    async fn sql_rewrites_ctes_and_joins_and_rejects_unexposed_relations() {
        let s = state();
        let p = principal();
        let out=resolve_sql(&s,&p,SqlRequest{sql:"WITH candidates AS (SELECT id FROM \"recruitment/tables/talent\") SELECT count(*) FROM candidates".into()}).unwrap();
        let query = out["body"]["query"].as_str().unwrap();
        assert!(query.contains("\"recruitment/tables/talent\""));
        assert!(query.contains("FROM candidates"));
        for sql in [
            "SELECT * FROM auth_users",
            "SELECT * FROM public.talents",
            "SELECT * FROM \"private/table\"",
            "SELECT 1; SELECT 2",
            "DELETE FROM \"recruitment/tables/talent\"",
        ] {
            assert!(
                resolve_sql(&s, &p, SqlRequest { sql: sql.into() }).is_err(),
                "accepted {sql}"
            );
        }
    }
}
