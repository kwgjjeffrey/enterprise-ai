//! Invocation resolves assets into explicit request descriptions; the caller owns execution.
use crate::{auth::Principal, http::Error, metadata::Catalog};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlparser::{
    ast::{Ident, ObjectName, Query, VisitMut, VisitorMut},
    dialect::PostgreSqlDialect,
    parser::Parser,
};
use std::{
    collections::{BTreeMap, HashSet},
    ops::ControlFlow,
};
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
struct Rewrite<'a> {
    catalog: &'a Catalog,
    p: &'a Principal,
    bindings: &'a BTreeMap<String, Value>,
    endpoint: Option<String>,
    source: Option<String>,
    scopes: Vec<HashSet<String>>,
    assets: Vec<String>,
}
impl VisitorMut for Rewrite<'_> {
    type Break = String;
    fn pre_visit_query(&mut self, q: &mut Query) -> ControlFlow<String> {
        let mut scope = self.scopes.last().cloned().unwrap_or_default();
        if let Some(w) = &q.with {
            for c in &w.cte_tables {
                scope.insert(c.alias.name.value.clone());
            }
        }
        self.scopes.push(scope);
        ControlFlow::Continue(())
    }
    fn post_visit_query(&mut self, _: &mut Query) -> ControlFlow<String> {
        self.scopes.pop();
        ControlFlow::Continue(())
    }
    fn pre_visit_relation(&mut self, name: &mut ObjectName) -> ControlFlow<String> {
        if name.0.len() != 1 {
            return ControlFlow::Break(
                "Use quoted table asset paths, not physical database names.".into(),
            );
        }
        let path = &name.0[0].value;
        if self.scopes.last().is_some_and(|s| s.contains(path)) {
            return ControlFlow::Continue(());
        }
        let Some(_) = self
            .catalog
            .assets
            .get(path)
            .filter(|a| a.document["type"] == "table" && self.p.can_invoke(path))
        else {
            return ControlFlow::Break(format!("Table asset not found or not accessible: {path}"));
        };
        let Some(b) = self.bindings.get(path) else {
            return ControlFlow::Break(
                "The invocation projection is unavailable for this table.".into(),
            );
        };
        let source = b["source"].as_str().unwrap_or("").to_owned();
        if self.source.as_ref().is_some_and(|s| s != &source) {
            return ControlFlow::Break("A query must use a single data source.".into());
        }
        let Some(base) = b["origin"].as_str() else {
            return ControlFlow::Break("SQL invocation origin missing".into());
        };
        let endpoint = match url::Url::parse(base)
            .and_then(|u| u.join(b["endpoint"].as_str().unwrap_or("")))
        {
            Ok(u) => u.to_string(),
            Err(_) => return ControlFlow::Break("Invalid SQL endpoint".into()),
        };
        if self.endpoint.as_ref().is_some_and(|e| e != &endpoint) {
            return ControlFlow::Break("SQL endpoint mismatch".into());
        }
        self.endpoint = Some(endpoint);
        self.source = Some(source);
        self.assets.push(path.clone());
        let (Some(schema), Some(table)) = (b["schema"].as_str(), b["table"].as_str()) else {
            return ControlFlow::Break("SQL physical binding missing".into());
        };
        name.0 = vec![
            Ident::with_quote('"', schema),
            Ident::with_quote('"', table),
        ];
        ControlFlow::Continue(())
    }
}
pub fn resolve_sql(
    s: &crate::AppState,
    p: &Principal,
    r: SqlRequest,
    bindings: &BTreeMap<String, Value>,
) -> Result<Value, Error> {
    if r.sql.len() > 16000 {
        return Err(Error::invalid("SQL is too large."));
    }
    let mut statements = Parser::parse_sql(&PostgreSqlDialect {}, &r.sql)
        .map_err(|e| Error::invalid(e.to_string()))?;
    if statements.len() != 1 || !matches!(statements[0], sqlparser::ast::Statement::Query(_)) {
        return Err(Error::invalid("Supply one SELECT query."));
    }
    let mut rewrite = Rewrite {
        catalog: &s.catalog,
        p,
        bindings,
        endpoint: None,
        source: None,
        scopes: Vec::new(),
        assets: Vec::new(),
    };
    if let ControlFlow::Break(e) = statements.visit(&mut rewrite) {
        return Err(Error::invalid(e));
    }
    let url = rewrite
        .endpoint
        .ok_or_else(|| Error::invalid("Reference at least one quoted table asset path."))?;
    Ok(
        json!({"kind":"http","method":"POST","url":url,"body":{"query":statements[0].to_string()},"assets":rewrite.assets,"revision":s.catalog.revision}),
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
        let catalog = Catalog::load(
            &std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../semantic-assets"),
        )
        .unwrap();
        let targets = BTreeMap::from([("recruitment".into(), "https://app.example".into())]);
        crate::invocation::extract(&catalog, &targets).unwrap();
        crate::AppState {
            catalog: std::sync::Arc::new(catalog),
            pool: sqlx::postgres::PgPoolOptions::new()
                .connect_lazy("postgresql://localhost/unused")
                .unwrap(),
            embedding: None,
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
        assert_eq!(out["target"]["route"], "/jobs");
        assert_eq!(out["target"]["handler"], "recruitment/jobs/list");
        assert_eq!(out["asset_path"], "recruitment/jobs/list");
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
        assert!(query.contains("\"public\".\"talents\""));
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
