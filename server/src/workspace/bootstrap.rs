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
            result = format!("{head}{}{tail}", if include { links } else { "" });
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
    embed(
        &preload(&html.ok()?, uri != "/docs"),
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
