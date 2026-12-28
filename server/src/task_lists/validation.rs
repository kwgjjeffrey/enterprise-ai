use super::model::*;
use crate::http::ApiError;
use chrono::NaiveDate;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};

fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.into())
}
pub fn valid_id(s: &str) -> bool {
    (1..=100).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        && !matches!(s, "__proto__" | "constructor" | "prototype")
}
fn string(v: &Value, max: usize) -> bool {
    v.as_str()
        .is_some_and(|s| !s.contains('\0') && s.chars().count() <= max)
}
fn name(v: &Value) -> bool {
    string(v, 180) && !v.as_str().unwrap().trim().is_empty()
}
fn keys(v: &Value, keys: &[&str]) -> bool {
    v.as_object()
        .is_some_and(|m| m.keys().all(|k| keys.contains(&k.as_str())))
}
pub fn source() -> Value {
    json!({"capability":"organization.people.search","version":1,
       "method":{"tool":"recruitment/api/task-lists/field-search","arguments":{"id":"$list.id","fieldId":"$field.id","query":"$query"},"returns":{"value":"items[].value","label":"items[].label"}}})
}
// An imported list may describe the Colab method. Only the named capability
// is portable. The host always supplies the actual method from its own registry.
pub fn normalize(fields: &mut [Value]) -> Result<(), ApiError> {
    for f in fields {
        if f["type"] == "identity" {
            if let Some(src) = f.get("dataSource")
                && (src["capability"] != "organization.people.search"
                    || src["version"] != 1
                    || (src.get("method").is_some()
                        && src["method"]
                            != json!({"tool":"colab-canvas","operation":"field-search","arguments":{"ref":"$canvas.ref","list":"$list.id","field":"$field.id","query":"$query"},"parameters":{"query":{"type":"string","minLength":1,"maxLength":200}},"returns":{"value":"items[].value","label":"items[].label"}})
                        && src["method"] != source()["method"]))
            {
                return Err(invalid("Unknown directory source."));
            }
            f["dataSource"] = source();
        }
    }
    Ok(())
}
pub fn validate(list: &List) -> Result<(), ApiError> {
    if list.version != 1
        || list.title.trim().is_empty()
        || list.title.chars().count() > 180
        || list.title.contains('\0')
    {
        return Err(invalid(
            "Use a version 1 task list with a title of 1–180 characters.",
        ));
    }
    if !(1..=30).contains(&list.fields.len()) || list.items.len() > 1000 {
        return Err(invalid(
            "A list supports 1–30 fields and up to 1,000 tasks.",
        ));
    }
    let mut fields = HashMap::new();
    for f in &list.fields {
        let id = f["id"].as_str().unwrap_or("");
        if !valid_id(id)
            || fields.insert(id, f).is_some()
            || !name(&f["name"])
            || !keys(
                f,
                &[
                    "id",
                    "type",
                    "name",
                    "required",
                    "options",
                    "accepts",
                    "dataSource",
                ],
            )
            || f.get("required").is_some_and(|v| !v.is_boolean())
        {
            return Err(invalid(
                "Check field names, required flags and unique field IDs.",
            ));
        }
        let kind = f["type"].as_str().unwrap_or("");
        if kind != "identity" && (f.get("dataSource").is_some() || f.get("accepts").is_some())
            || !kind.ends_with("_select") && f.get("options").is_some()
        {
            return Err(invalid("Field settings do not match the type."));
        }
        match kind {
            "single_select" | "multi_select" => {
                let opts = f["options"]
                    .as_array()
                    .filter(|o| (1..=100).contains(&o.len()))
                    .ok_or_else(|| invalid("Provide 1–100 options."))?;
                let mut seen = HashSet::new();
                for o in opts {
                    let id = o["id"].as_str().unwrap_or("");
                    if !valid_id(id)
                        || !seen.insert(id)
                        || !name(&o["name"])
                        || !keys(o, &["id", "name", "color"])
                        || o.get("color").is_some_and(|c| {
                            !c.as_str().is_some_and(|c| {
                                c.len() == 7
                                    && c.starts_with('#')
                                    && c[1..].bytes().all(|b| b.is_ascii_hexdigit())
                            })
                        })
                    {
                        return Err(invalid(
                            "Each option needs a unique ID, a name and an optional #RRGGBB color.",
                        ));
                    }
                }
            }
            "identity" => {
                if f.get("accepts").is_some_and(|a| {
                    !a.as_array().is_some_and(|a| {
                        !a.is_empty() && a.iter().all(|s| s == "member" || s == "agent")
                    })
                }) {
                    return Err(invalid("Choose members, agents or both."));
                }
            }
            "text" | "boolean" | "number" | "date" => {}
            _ => return Err(invalid("Unsupported field type.")),
        }
    }
    if !list.roles.contains_key("title") {
        return Err(invalid("Bind title to a text field."));
    }
    for (role, id) in &list.roles {
        let kind = match role.as_str() {
            "title" => "text",
            "status" => "single_select",
            "assignee" => "identity",
            _ => return Err(invalid("Unknown task role.")),
        };
        if fields
            .get(id.as_str().unwrap_or(""))
            .is_none_or(|f| f["type"] != kind)
        {
            return Err(invalid(&format!(
                "The {role} role requires a {kind} field."
            )));
        }
    }
    let mut ids = HashSet::new();
    for item in &list.items {
        if !valid_id(&item.id)
            || !ids.insert(&item.id)
            || item.values.keys().any(|k| !fields.contains_key(k.as_str()))
        {
            return Err(invalid("Duplicate task ID, invalid ID or unknown field."));
        }
        for (&id, f) in &fields {
            let value = item.values.get(id).unwrap_or(&Value::Null);
            let required = f["required"] == true;
            if value.is_null() || value == "" {
                if required {
                    return Err(invalid(&format!(
                        "{} is required.",
                        f["name"].as_str().unwrap()
                    )));
                }
                continue;
            }
            let option = |v: &Value| {
                f["options"]
                    .as_array()
                    .is_some_and(|a| a.iter().any(|o| o["id"] == *v))
            };
            let ok = match f["type"].as_str().unwrap() {
                "text" => {
                    string(value, 10000)
                        && (!required || !value.as_str().unwrap().trim().is_empty())
                }
                "number" => value.as_f64().is_some_and(f64::is_finite),
                "boolean" => value.is_boolean(),
                "date" => value.as_str().is_some_and(|v| {
                    v.len() == 10
                        && NaiveDate::parse_from_str(v, "%Y-%m-%d")
                            .is_ok_and(|d| d.to_string() == v)
                }),
                "single_select" => option(value),
                "multi_select" => value.as_array().is_some_and(|a| {
                    (!required || !a.is_empty())
                        && a.len() <= 100
                        && a.iter().all(option)
                        && a.iter().collect::<HashSet<_>>().len() == a.len()
                }),
                "identity" => identity(f, value),
                _ => false,
            };
            if !ok {
                return Err(invalid(&format!(
                    "Invalid value for {}. Check its type and any options already in use.",
                    f["name"].as_str().unwrap()
                )));
            }
        }
    }
    if serde_json::to_vec(list).unwrap().len() > 4 * 1024 * 1024 {
        return Err(invalid("Task lists can contain up to 4 MiB of data."));
    }
    Ok(())
}
fn identity(f: &Value, v: &Value) -> bool {
    let kind = &v["type"];
    (kind == "member" || kind == "agent")
        && f["accepts"].as_array().is_none_or(|a| a.contains(kind))
        && v["id"].as_str().is_some_and(|s| {
            !s.is_empty()
                && s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
        && keys(
            v,
            &["type", "id", "name", "username", "avatarUrl", "identity"],
        )
        && ["name", "username", "avatarUrl"]
            .iter()
            .all(|k| v[*k].is_null() || string(&v[*k], 2048))
        && (v["identity"].is_null()
            || keys(&v["identity"], &["provider", "subject"])
                && name(&v["identity"]["provider"])
                && name(&v["identity"]["subject"]))
}
