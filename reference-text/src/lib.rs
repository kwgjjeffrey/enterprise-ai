//! Render authorized object data once for humans and models. This module
//! owns neither access nor navigation. It only formats the supplied page.
mod sheet;
#[cfg(test)]
mod tests;
use serde_json::Value;
use std::fmt::Write;

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}

// Keep embedded newlines visibly within the quoted field. A message cannot
// manufacture a peer message, a continuation or the object's address line.
fn line(s: &str) -> String {
    s.replace('\r', "\\r")
        .replace('\t', "\\t")
        .replace('\n', "\n    ")
}

fn more(out: &mut String, page: &Value, path: &str) {
    if let Some(cursor) = page["next"].as_str() {
        let revision = text(&page["revision"]);
        let _ = write!(out, "\nMore {path} revision={revision} cursor={cursor}");
    }
}

fn timestamp(ms: i64) -> String {
    chrono::DateTime::from_timestamp_millis(ms)
        .map(|time| time.format("%Y-%m-%d %H:%M UTC").to_string())
        .unwrap_or_default()
}

// A human @mention is a link, not a request to include private target data.
// Only the referring object's visible page can contribute new addresses.
fn references(out: &mut String, value: &Value) {
    let links = list(&value["references"]);
    if links.is_empty() {
        return;
    }
    let base = value["start"].as_u64().unwrap_or_default();
    let chars: Vec<_> = text(&value["text"]).chars().collect();
    let mut seen = std::collections::HashSet::new();
    for item in links {
        let (Some(path), Some(start), Some(end)) = (
            item["path"].as_str(),
            item["start"].as_u64(),
            item["end"].as_u64(),
        ) else {
            continue;
        };
        if start < base || start >= end || !seen.insert(path) {
            continue;
        }
        let label = chars
            .get((start - base) as usize..(end - base) as usize)
            .map(|s| s.iter().collect::<String>())
            .unwrap_or_else(|| "Reference".to_owned());
        let _ = write!(out, "\n    {}  {}", line(&label), line(path));
    }
}

fn message(out: &mut String, m: &Value, detailed: bool, disambiguate: bool, single: bool) {
    out.push('\n');
    if detailed && let Some(ms) = m["sentAt"].as_i64() {
        let _ = write!(out, "{}  ", timestamp(ms));
    }
    out.push_str(&line(text(&m["author"])));
    if disambiguate && let Some(id) = m["senderId"].as_str() {
        let _ = write!(out, " (@{})", line(id));
    }
    if m["identity"] == "agent" || m["agent"].is_string() {
        let _ = write!(
            out,
            " [{}]",
            line(m["agent"].as_str().unwrap_or("assistant"))
        );
    }
    if let Some(body) = m["text"].as_str().filter(|s| !s.is_empty()) {
        out.push_str(" — ");
        if single {
            out.push_str(body)
        } else {
            out.push_str(&line(body));
        }
    }
    references(out, m);
    let file = &m["attachment"];
    if let Some(path) = file["path"]
        .as_str()
        .or_else(|| m["links"]["attachment"].as_str())
    {
        let _ = write!(out, "\n    File {}  {path}", line(text(&file["name"])));
    }
    more(out, m, text(&m["path"]));
}

fn chat(out: &mut String, value: &Value, path: &str) {
    let root = value["type"] == "chat";
    let page = if root {
        let kind = if value["kind"] == "group" {
            "Group"
        } else {
            "Chat"
        };
        let _ = write!(out, "\n{kind} · {}", line(text(&value["name"])));
        if kind == "Group"
            && let Some(count) = value["memberCount"].as_u64()
        {
            let _ = write!(out, " ({count})");
        }
        &value["preview"]["messages"]
    } else {
        value
    };
    let items = list(&page["items"]);
    if items.is_empty() {
        out.push_str("\nNo messages");
    }
    for m in items {
        let duplicate = items
            .iter()
            .any(|other| m["author"] == other["author"] && m["senderId"] != other["senderId"]);
        message(out, m, !root || items.len() > 1, duplicate, false);
    }
    if root {
        more(out, page, &format!("{path}/messages"))
    } else {
        more(out, page, path)
    }
}

fn scalar(value: &Value) -> String {
    match value {
        Value::Null => String::new(),
        Value::String(s) => line(s),
        Value::Bool(v) => v.to_string(),
        Value::Number(n) => n.to_string(),
        Value::Array(values) => values
            .iter()
            .map(scalar)
            .filter(|v| !v.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        Value::Object(map) => map
            .iter()
            .filter_map(|(key, value)| {
                let val = scalar(value);
                (!val.is_empty()).then(|| format!("{} {val}", line(key)))
            })
            .collect::<Vec<_>>()
            .join(" · "),
    }
}

// Only drop keys from the transport envelope. A nested contract may itself
// define fields named id, path, revision, start or end.
fn record(out: &mut String, value: &Value, path: &str) {
    let Some(fields) = value.as_object() else {
        return;
    };
    let kind = text(&value["type"]);
    let _ = write!(out, "\n{kind}");
    for (key, v) in fields {
        if matches!(
            key.as_str(),
            "id" | "type"
                | "revision"
                | "start"
                | "end"
                | "seq"
                | "next"
                | "path"
                | "links"
                | "items"
                | "downloadPath"
                | "chatId"
                | "departmentId"
        ) {
            continue;
        }
        let content = if key == "updatedAt"
            && let Some(ms) = v.as_i64()
        {
            timestamp(ms)
        } else {
            scalar(v)
        };
        if !content.is_empty() {
            let _ = write!(out, "\n{key}  {content}");
        }
    }
    if let Some(relations) = value["links"].as_object() {
        for (name, link) in relations {
            if let Some(target) = link.as_str()
                && target != path
                && !path.starts_with(&format!("{target}/"))
            {
                let _ = write!(out, "\n{name}  {target}");
            }
        }
    }
    if let Some(rows) = value["items"].as_array() {
        if rows.is_empty() {
            out.push_str(" (0)");
        }
        for item in rows {
            let sub = text(&item["path"]);
            if !sub.is_empty() {
                let _ = write!(out, "\n{sub}");
            }
            record(out, item, sub);
        }
    }
    more(out, value, path);
}

pub fn render(value: &Value) -> String {
    let path = text(&value["path"]);

    // The first line is both a usable view address and the binding verified
    // by history replay. Full copies of every parent and child URI are avoided.
    let mut out = path.to_owned();
    match text(&value["type"]) {
        "chat" | "messages" => chat(&mut out, value, path),
        "message" => message(&mut out, value, true, false, true),
        "document" | "cellText" => {
            if let Some(title) = value["title"].as_str() {
                let _ = write!(out, "\n{}", line(title));
            }
            out.push('\n');
            out.push_str(text(&value["text"]));
            references(&mut out, value);
            more(&mut out, value, path);
        }
        "workbook" | "worksheet" | "range" => sheet::write(&mut out, value, path),
        "members" => {
            let entries = list(&value["items"]);
            let _ = write!(out, "\nMembers ({})", entries.len());
            for m in entries {
                let _ = write!(
                    out,
                    "\n{}  @{}",
                    line(text(&m["displayName"])),
                    line(text(&m["userId"]))
                );
                if m["role"] == "owner" {
                    out.push_str(" (owner)");
                }
                if let Some(person) = m["links"]["person"].as_str() {
                    let _ = write!(out, "  {person}");
                }
            }
            more(&mut out, value, path);
        }
        _ => record(&mut out, value, path),
    }
    out
}
