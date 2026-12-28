//! A browser navigation to Docs can carry its first authenticated reads.
//! Dispatch only fixed GETs through the existing API router. That retains
//! session, semantic asset and document membership checks on every visit.
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{HeaderMap, Method, header},
    middleware::Next,
    response::{Html, IntoResponse, Response},
};
use serde_json::{Value, json};
use std::{path::PathBuf, time::Duration};
use tower::ServiceExt;
use uuid::Uuid;

#[derive(Clone)]
pub struct Entry {
    pub api: Router,
    pub index: PathBuf,
}

// Never turn arbitrary paths or query strings into server-side subrequests.
// Filtered pages, previews, iframes and non-browser clients use the normal SPA.
fn resource(req: &Request) -> Option<String> {
    let headers = req.headers();
    if req.method() != Method::GET
        || req.uri().query().is_some()
        || headers.get("sec-fetch-dest")?.as_bytes() != b"document"
        || !headers.contains_key(header::COOKIE)
        || headers.contains_key(header::AUTHORIZATION)
        || headers.contains_key("sec-purpose")
        || headers.contains_key("purpose")
    {
        return None;
    }
    let uri = req.uri().path();
    if uri == "/docs" {
        return Some("/api/workspace/files?q=&scope=all&kind=all&offset=0".into());
    }
    let raw = uri.strip_prefix("/docs/")?;
    let id = Uuid::parse_str(raw).ok()?;
    (id.to_string() == raw).then(|| format!("/api/docs/{id}?since=0"))
}

async fn read(api: &Router, headers: &HeaderMap, target: &str, limit: usize) -> Option<Value> {
    let mut req = Request::get(target).body(Body::empty()).ok()?;
    if target.starts_with("/api/docs/") {
        req.extensions_mut()
            .insert(crate::documents::api::OpeningPreview);
    }
    for cookie in headers.get_all(header::COOKIE) {
        req.headers_mut().append(header::COOKIE, cookie.clone());
    }
    let response = api.clone().oneshot(req).await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let bytes = to_bytes(response.into_body(), limit).await.ok()?;
    serde_json::from_slice(&bytes).ok()
}

// The opening HTML is a plain-text projection of the same response that
// React consumes. Fixed routes and parsed UUIDs are the only href sources.
// All user data is written into text nodes, never attributes or raw markup.
fn escaped(value: &str) -> String {
    value
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
}

fn opening(initial: &mut Value, editor: bool) -> Option<String> {
    use std::fmt::Write;

    let mut content = String::new();
    if editor {
        let title = escaped(initial.get("title")?.as_str()?);
        let text = initial.as_object_mut()?.remove("preview")?;
        let text = text.as_str()?;
        let mut body = text.chars().take(2400).collect::<String>();
        if body.len() < text.len() {
            body.push('…');
        }
        write!(content,
            r#"<header><a href="/docs">← Docs</a><span role="status">Opening editor…</span></header><article><h1>{title}</h1><p>{}</p></article>"#,
            escaped(&body)
        ).ok()?;
    } else {
        let items = initial.get("items")?.as_array()?;
        for item in items {
            if item["archived"] != false {
                continue;
            }
            let Some(id) = item["id"]
                .as_str()
                .and_then(|raw| Uuid::parse_str(raw).ok())
            else {
                continue;
            };
            let (app, label) = match item["kind"].as_str() {
                Some("document") => ("docs", "Document"),
                Some("spreadsheet") => ("sheets", "Spreadsheet"),
                Some("taskList") => ("tasks", "Task list"),
                _ => continue,
            };
            write!(
                content,
                r#"<a href="/{app}/{id}"><b>{}</b><span>{label}</span><span>{}</span></a>"#,
                escaped(item["title"].as_str()?),
                escaped(item["ownerName"].as_str().unwrap_or_default())
            )
            .ok()?;
        }
        if content.is_empty() {
            return None;
        }
        content = format!(r#"<nav aria-label="Files"><h1>Docs</h1>{content}</nav>"#);
    }
    Some(format!(
        r#"<section id="docs-opening" aria-busy="true">{content}</section>"#
    ))
}

fn first_view(html: String, initial: &mut Value, editor: bool) -> String {
    let Some((head, rest)) = html.split_once(r#"<div id="root"></div>"#) else {
        return html;
    };
    let Some(view) = opening(initial, editor) else {
        return html;
    };
    // The tiny opening style is in the head. Preload the full styles in
    // parallel but apply them AFTER the readable HTML, before module startup.
    let mut start = String::new();
    let mut styles = String::new();
    for tag in head.split_inclusive('>') {
        if tag.trim_start().starts_with(r#"<link rel="stylesheet""#) {
            styles.push_str(tag);
            start.push_str(&tag.replacen(r#"rel="stylesheet""#, r#"rel="preload" as="style""#, 1));
        } else {
            start.push_str(tag);
        }
    }
    format!(r#"{start}<div id="root">{view}</div>{styles}{rest}"#)
}

fn embed(html: &str, data: &Value) -> Option<String> {
    let (head, tail) = html.split_once("</body>")?;
    // JSON script elements are raw text. In particular, a title containing
    // </script> must never be able to terminate the data element.
    let json = data.to_string().replace('<', "\\u003c");
    Some(format!(
        r#"{head}<script id="docs-entry" type="application/json">{json}</script></body>{tail}"#
    ))
}

fn preload(html: &str, editor: bool) -> String {
    let mut result = html.to_owned();
    for (prefix, include) in [("<!--docs-preload:", true), ("<!--editor-preload:", editor)] {
        if let Some((head, rest)) = result.split_once(prefix)
            && let Some((links, tail)) = rest.split_once("-->")
        {
            // The library warms its editor in the background. Queue that
            // transfer below the active screen instead of waiting for the
            // entire React bootstrap to execute before it can even start.
            let low;
            let priority = if include {
                links
            } else {
                low = links.replace(
                    r#"rel="modulepreload""#,
                    r#"rel="modulepreload" fetchpriority="low""#,
                );
                &low
            };
            result = format!("{head}{priority}{tail}");
        }
    }
    result
}

async fn prepare(entry: Entry, headers: &HeaderMap, uri: &str, path: &str) -> Option<String> {
    let query = url::form_urlencoded::Serializer::new(String::new())
        .append_pair("workspace", "true")
        .append_pair("page", uri)
        .finish();
    let auth = format!("/api/auth/session?{query}");
    let (html, session, initial) = tokio::join!(
        tokio::fs::read_to_string(entry.index),
        read(&entry.api, headers, &auth, 64 * 1024),
        read(&entry.api, headers, path, 256 * 1024)
    );
    let session = session?;
    if session["user"]["id"].as_str().is_none()
        || session["pageAccess"]["allowed"] != true
        || session["pageAccess"]["uri"] != uri
    {
        return None;
    }
    let editor = uri != "/docs";
    let mut initial = initial.unwrap_or(Value::Null);
    let html = first_view(preload(&html.ok()?, editor), &mut initial, editor);
    embed(
        &html,
        &json!({"auth":auth,"session":session,"path":path,"data":initial}),
    )
}

pub async fn docs(State(entry): State<Entry>, req: Request, next: Next) -> Response {
    // Never make a slow service a dependency of the HTML shell. If the
    // bounded read fails, the browser can still load, sign in and retry.
    if let Some(path) = resource(&req)
        && let Ok(Some(html)) = tokio::time::timeout(
            Duration::from_millis(250),
            prepare(entry, req.headers(), req.uri().path(), &path),
        )
        .await
    {
        return (
            [
                (header::CACHE_CONTROL, "private, no-store"),
                (header::VARY, "Cookie, Sec-Fetch-Dest"),
            ],
            Html(html),
        )
            .into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_top_level_canonical_documents() {
        let route = |path: &str| {
            resource(
                &Request::get(path)
                    .header("sec-fetch-dest", "document")
                    .header(header::COOKIE, "example")
                    .body(Body::empty())
                    .unwrap(),
            )
        };
        assert!(route("/docs").is_some());
        let id = Uuid::new_v4();
        assert_eq!(
            route(&format!("/docs/{id}")),
            Some(format!("/api/docs/{id}?since=0"))
        );
        for path in [
            "/",
            "/docs/",
            "/docs?q=example",
            "/docs/../jobs",
            "/docs/%2f",
            "/messages",
        ] {
            assert_eq!(route(path), None);
        }
    }

    #[test]
    fn files_are_safe_links_before_styles_finish() {
        let id = Uuid::new_v4();
        let mut data = json!({"items":[
            {"kind":"spreadsheet", "archived":false, "id":id, "title":"A&B <", "ownerName":"<img>"},
            {"kind":"document","archived":false,"id":"javascript:test","title":"bad"},
            {"kind":"document","archived":true,"id":id,"title":"deleted"}
        ]});
        let html = first_view(
            r#"<head><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div></body>"#.into(),
            &mut data, false
        );
        assert!(html.contains(&format!("/sheets/{id}")));
        assert!(html.contains("A&amp;B &lt;"));
        assert!(html.contains("&lt;img&gt;"));
        assert!(!html.contains("javascript:") && !html.contains("deleted"));
        assert!(html.find("preload").unwrap() < html.find("docs-opening").unwrap());
        assert!(html.find("docs-opening").unwrap() < html.find("stylesheet").unwrap());
    }

    #[test]
    fn preview_is_bounded_and_contains_no_user_markup() {
        let text = "</p><script>no</script>".to_owned() + &"文".repeat(2600);
        let mut data = json!({"title":"</style>", "preview":text,"snapshot":"abc"});
        let page = opening(&mut data, true).unwrap();
        assert!(!page.contains("<script") && !page.contains("</style>"));
        assert!(page.contains("…</p>"));
        assert_eq!(data, json!({"title":"</style>", "snapshot":"abc"}));
    }

    #[test]
    fn safely_embeds_user_text() {
        let text = "</ScRiPt><script>1</script><!--<>&🎉";
        let html = embed("<body></body>", &json!(text)).unwrap();
        assert_eq!(html.matches('<').count(), 4);
        let value = html
            .split_once("json\">")
            .unwrap()
            .1
            .split_once("</script>")
            .unwrap()
            .0;
        assert_eq!(serde_json::from_str::<String>(value).unwrap(), text);
    }
}
