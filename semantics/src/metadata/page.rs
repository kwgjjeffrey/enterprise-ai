//! Business page descriptions are distinct from the application's full execution schema.
use serde_json::{Map, Value, json};

pub fn input_contract(view: &Value) -> anyhow::Result<Value> {
    // Existing applications remain readable while they migrate their publications.
    if let Some(schema) = view.get("params") {
        return Ok(schema.clone());
    }
    let mut properties = Map::new();
    for section in ["context", "inputs"] {
        if let Some(fields) = view.get(section) {
            let fields = fields
                .as_object()
                .ok_or_else(|| anyhow::anyhow!("{section} must be a field mapping"))?;
            for (name, field) in fields {
                anyhow::ensure!(
                    !properties.contains_key(name),
                    "Duplicate context/input field {name}"
                );
                properties.insert(name.clone(), field_contract(field)?);
            }
        }
    }
    if let Some(actions) = view["actions"]
        .as_object()
        .filter(|actions| !actions.is_empty())
    {
        properties.insert(
            "action".into(),
            json!({"type":"string","enum":actions.keys().collect::<Vec<_>>()}),
        );
    }
    Ok(json!({"type":"object","properties":properties,"additionalProperties":false}))
}

fn field_contract(field: &Value) -> anyhow::Result<Value> {
    let mut schema =
        json!({"type":field.get("type").ok_or_else(||anyhow::anyhow!("Field type missing"))?});
    if field["nullable"] == true {
        let mut types = match &schema["type"] {
            Value::Array(types) => types.clone(),
            value => vec![value.clone()],
        };
        types.push(json!("null"));
        schema["type"] = json!(types);
    }
    if let Some(values) = field["values"].as_array() {
        let mut values = values
            .iter()
            .map(|item| item["value"].clone())
            .collect::<Vec<_>>();
        if field["nullable"] == true {
            values.push(Value::Null);
        }
        schema["enum"] = json!(values);
    }
    if let Some(fields) = field["fields"].as_object() {
        let mut properties = Map::new();
        for (key, value) in fields {
            properties.insert(key.clone(), field_contract(value)?);
        }
        schema["properties"] = json!(properties);
        schema["additionalProperties"] = json!(false);
    }
    if let Some(items) = field.get("items") {
        schema["items"] = field_contract(items)?;
    }
    for (source, target) in [("min", "minimum"), ("max", "maximum")] {
        if let Some(value) = field["range"].get(source) {
            schema[target] = value.clone();
        }
    }
    Ok(schema)
}

pub fn validate(view: &Value) -> anyhow::Result<()> {
    for key in ["view", "display_name", "group", "description"] {
        anyhow::ensure!(
            view[key]
                .as_str()
                .is_some_and(|text| !text.trim().is_empty()),
            "Missing page view {key}"
        );
    }
    for section in ["context", "inputs", "returns"] {
        if let Some(fields) = view.get(section) {
            for field in fields
                .as_object()
                .ok_or_else(|| anyhow::anyhow!("Invalid {section}"))?
                .values()
            {
                validate_field(field, section == "returns")?;
            }
        }
    }
    let contract = input_contract(view)?;
    for name in view["requires_context"].as_array().into_iter().flatten() {
        anyhow::ensure!(
            name.as_str()
                .is_some_and(|name| view["context"].get(name).is_some()),
            "Unknown required page context"
        );
    }
    if let Some(actions) = view["actions"].as_object() {
        for action in actions.values() {
            anyhow::ensure!(
                action["description"]
                    .as_str()
                    .is_some_and(|text| !text.is_empty()),
                "Missing action meaning"
            );
            for name in action["requires"].as_array().into_iter().flatten() {
                anyhow::ensure!(
                    name.as_str()
                        .is_some_and(|name| view["inputs"].get(name).is_some()),
                    "Unknown required action input"
                );
            }
            for field in action["returns"]
                .as_object()
                .ok_or_else(|| anyhow::anyhow!("Missing action returns"))?
                .values()
            {
                validate_field(field, true)?;
            }
        }
    }
    jsonschema::validator_for(&contract)?;
    Ok(())
}
fn validate_field(field: &Value, output: bool) -> anyhow::Result<()> {
    anyhow::ensure!(
        field["type"].is_string() || field["type"].is_array(),
        "Missing semantic field type"
    );
    anyhow::ensure!(
        field["description"]
            .as_str()
            .is_some_and(|text| !text.trim().is_empty()),
        "Missing semantic field meaning"
    );
    for key in [
        "pattern",
        "default",
        "maxLength",
        "minLength",
        "required",
        "additionalProperties",
        "properties",
        "ui",
    ] {
        anyhow::ensure!(
            field.get(key).is_none(),
            "Execution keyword {key} leaked into business semantics"
        );
    }
    anyhow::ensure!(
        !output || field.get("source").is_none(),
        "Input choice source attached to output field"
    );
    if let Some(fields) = field["fields"].as_object() {
        for field in fields.values() {
            validate_field(field, output)?;
        }
    }
    if let Some(items) = field.get("items") {
        validate_field(items, output)?;
    }
    Ok(())
}

/// A single page has a flat contract; a page with tabs may factor common parameters once.
pub fn definition(document: &Value, name: &str) -> Option<Value> {
    if document["schema_version"] != 3 {
        return document["views"]
            .as_array()?
            .iter()
            .find(|view| view["view"] == name)
            .cloned();
    }
    let Some(views) = document["views"].as_array() else {
        return (name == document["invocation"]["view"].as_str().unwrap_or("main"))
            .then(|| document.clone());
    };
    let mut view = views.iter().find(|view| view["view"] == name)?.clone();
    let mut params = document["params"].as_object().cloned().unwrap_or_default();
    params.extend(view["params"].as_object().cloned().unwrap_or_default());
    view["params"] = json!(params);
    let mut required = document["requires"].as_array().cloned().unwrap_or_default();
    required.extend(view["requires"].as_array().cloned().unwrap_or_default());
    view["requires"] = json!(required);
    Some(view)
}
pub fn action_contract(view: &Value, action: Option<&str>) -> anyhow::Result<Value> {
    let mut fields = view["params"].as_object().cloned().unwrap_or_default();
    if let Some(name) = action {
        let operation = view["actions"]
            .get(name)
            .ok_or_else(|| anyhow::anyhow!("Unknown page action"))?;
        fields.extend(operation["params"].as_object().cloned().unwrap_or_default());
    }
    let mut properties = Map::new();
    for (name, field) in fields {
        properties.insert(name, field_contract(&field)?);
    }
    if let Some(actions) = view["actions"]
        .as_object()
        .filter(|actions| !actions.is_empty())
    {
        properties.insert(
            "action".into(),
            json!({"type":"string","enum":actions.keys().collect::<Vec<_>>()}),
        );
        properties.insert("submit".into(), json!({"type":"boolean"}));
    }
    Ok(json!({"type":"object","properties":properties,"additionalProperties":false}))
}
pub fn validate_document(document: &Value) -> anyhow::Result<()> {
    anyhow::ensure!(
        document["display_name"]
            .as_str()
            .is_some_and(|v| !v.is_empty())
            || document["page"].is_string() && document["view"].is_string(),
        "Page identity missing"
    );
    if let Some(views) = document["views"]
        .as_array()
        .filter(|views| views.iter().all(|view| view["asset"].is_string()))
    {
        anyhow::ensure!(
            views.len() > 1
                && views
                    .iter()
                    .any(|view| view["view"] == document["default_view"]),
            "Invalid page tab index"
        );
        return Ok(());
    }
    let names = if let Some(views) = document["views"].as_array() {
        anyhow::ensure!(views.len() > 1, "A single page contract must be flat");
        let names = views
            .iter()
            .map(|view| view["view"].as_str().unwrap_or(""))
            .collect::<Vec<_>>();
        anyhow::ensure!(
            names.contains(&document["default_view"].as_str().unwrap_or("")),
            "Default tab missing"
        );
        names
    } else {
        vec![document["invocation"]["view"].as_str().unwrap_or("main")]
    };
    let mut unique = std::collections::HashSet::new();
    for name in names {
        anyhow::ensure!(
            !name.is_empty() && unique.insert(name),
            "Invalid/duplicate tab"
        );
        let view = definition(document, name).ok_or_else(|| anyhow::anyhow!("Missing view"))?;
        for section in ["params", "returns"] {
            for field in view[section]
                .as_object()
                .ok_or_else(|| anyhow::anyhow!("Missing page {section}"))?
                .values()
            {
                validate_field(field, section == "returns")?;
            }
        }
        for required in view["requires"].as_array().into_iter().flatten() {
            anyhow::ensure!(
                required
                    .as_str()
                    .is_some_and(|key| view["params"].get(key).is_some()),
                "Unknown page prerequisite"
            );
        }
        jsonschema::validator_for(&action_contract(&view, None)?)?;
        if let Some(actions) = view["actions"].as_object() {
            for (name, action) in actions {
                anyhow::ensure!(
                    action["description"]
                        .as_str()
                        .is_some_and(|v| !v.is_empty()),
                    "Action meaning missing"
                );
                for section in ["params", "returns", "draft"] {
                    for field in action[section]
                        .as_object()
                        .into_iter()
                        .flat_map(|fields| fields.values())
                    {
                        validate_field(field, section != "params")?;
                    }
                }
                for required in action["requires"].as_array().into_iter().flatten() {
                    anyhow::ensure!(
                        required
                            .as_str()
                            .is_some_and(|key| view["params"].get(key).is_some()
                                || action["params"].get(key).is_some()),
                        "Unknown action prerequisite"
                    );
                }
                jsonschema::validator_for(&action_contract(&view, Some(name))?)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn business_fields_build_a_partial_input_contract_without_technical_metadata() {
        let view = json!({"context":{"id":{"type":"string","description":"Record to open"}},"inputs":{"score":{"type":"integer","description":"Score out of 100","range":{"min":0,"max":100}}},"actions":{"save":{"description":"Save the score"}}});
        let schema = input_contract(&view).unwrap();
        let check = jsonschema::validator_for(&schema).unwrap();
        assert!(check.is_valid(&json!({"score":80,"action":"save"})));
        assert!(!check.is_valid(&json!({"score":101})));
        assert!(!check.is_valid(&json!({"hidden":true})));
        assert!(!check.is_valid(&json!({"action":"invented"})));
        assert!(check.is_valid(&json!({})));
    }
    #[test]
    fn returned_fields_cannot_carry_input_validation_keywords() {
        for key in ["default", "pattern", "required", "maxLength"] {
            let mut field = json!({"type":"string","description":"Candidate name"});
            field[key] = json!("unexpected");
            assert!(validate_field(&field, true).is_err());
        }
    }
}

/// Business page model: sections are parameter choices, not independently named assets.
pub fn business_definition(document: &Value, section: &str) -> Option<Value> {
    let mut result = if let Some(sections) = document["sections"].as_object() {
        sections.get(section)?.clone()
    } else if section
        == document["invocation"]["default_section"]
            .as_str()
            .unwrap_or("main")
    {
        document.clone()
    } else {
        return None;
    };
    let mut params = document["params"].as_object().cloned().unwrap_or_default();
    params.extend(result["params"].as_object().cloned().unwrap_or_default());
    result["params"] = json!(params);
    let mut requires = document["requires"].as_array().cloned().unwrap_or_default();
    for value in result["requires"].as_array().into_iter().flatten() {
        if !requires.contains(value) {
            requires.push(value.clone());
        }
    }
    result["requires"] = json!(requires);

    Some(result)
}
pub fn validate_business_page(document: &Value) -> anyhow::Result<()> {
    anyhow::ensure!(
        document["description"]
            .as_str()
            .is_some_and(|v| !v.is_empty()),
        "Missing page description"
    );
    anyhow::ensure!(
        document.get("display_name").is_none()
            && document.get("views").is_none()
            && document.get("page").is_none(),
        "Page contains retired view/display metadata"
    );
    let names: Vec<&str> = document["sections"]
        .as_object()
        .map(|s| s.keys().map(String::as_str).collect())
        .unwrap_or_else(|| {
            vec![
                document["invocation"]["default_section"]
                    .as_str()
                    .unwrap_or("main"),
            ]
        });
    for name in names {
        let definition = business_definition(document, name)
            .ok_or_else(|| anyhow::anyhow!("Unknown section"))?;
        for field in definition["params"]
            .as_object()
            .ok_or_else(|| anyhow::anyhow!("Page params missing"))?
            .values()
        {
            validate_field(field, false)?;
        }
        for meaning in definition["returns"]
            .as_object()
            .ok_or_else(|| anyhow::anyhow!("Page return meanings missing"))?
            .values()
        {
            anyhow::ensure!(
                meaning.as_str().is_some_and(|v| !v.is_empty()),
                "Returns must be field descriptions, not an output schema"
            );
        }
        jsonschema::validator_for(&action_contract(&definition, None)?)?;
    }
    Ok(())
}
