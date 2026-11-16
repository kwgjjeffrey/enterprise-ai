//! Search the meaning of resources, not implementation limits or deployment addresses.
use serde_json::Value;
pub fn text(document: &Value) -> String {
    let mut terms = Vec::new();
    collect(document, &mut terms);
    terms.join(" ")
}
fn collect(value: &Value, terms: &mut Vec<String>) {
    match value {
        Value::Object(object) => {
            for (key, value) in object {
                match key.as_str() {
                    "display_name" | "description" | "view" | "group" | "reference" | "format"
                    | "unit" | "clearing" | "value" | "label" | "name" => collect(value, terms),
                    "params" | "draft" | "context" | "inputs" | "returns" | "fields"
                    | "properties" | "actions" | "sections" => {
                        if let Some(fields) = value.as_object() {
                            for (name, field) in fields {
                                terms.push(name.clone());
                                collect(field, terms);
                            }
                        }
                    }
                    "views" | "columns" | "inputSchema" | "outputSchema" | "items" | "values"
                    | "enum" | "rules" => collect(value, terms),
                    _ => {}
                }
            }
        }
        Value::Array(items) => {
            for item in items {
                collect(item, terms);
            }
        }
        Value::String(value) => terms.push(value.clone()),
        _ => {}
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn business_names_and_choices_are_indexed_without_validation_or_bindings() {
        let body = text(
            &json!({"description":"Recruiting applications","views":[{"display_name":"Interview feedback","inputs":{"outcome":{"description":"Recommendation","values":[{"value":"yes","label":"Hire"}],"pattern":"secret_regex","default":"technical_default","maxLength":9876}},"returns":{"items":{"type":"array","items":{"fields":{"candidate":{"description":"Candidate name"}}}}}}],"invocation":{"route":"/private/deployment-path"}}),
        );
        for term in [
            "Recruiting",
            "Interview feedback",
            "outcome",
            "Recommendation",
            "Hire",
            "candidate",
        ] {
            assert!(body.contains(term));
        }
        for term in [
            "secret_regex",
            "technical_default",
            "9876",
            "/private/deployment-path",
            "maxLength",
        ] {
            assert!(!body.contains(term));
        }
    }
}
