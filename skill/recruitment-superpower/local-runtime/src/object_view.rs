//! The only App Server dynamic tool exposed by this host. It reuses the
//! signed-in user's catalog and function broker, including its audit trail.
use crate::broker::{Broker, Context};
use anyhow::{Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use reference_text::Include;
use serde_json::{Value, json};
use std::sync::Arc;
use tokio::task::JoinSet;

const FUNCTION: &str = "recruitment/api/objects/view";
const LIMIT: usize = 4;
pub type Pending = JoinSet<(Value, Value)>;

pub fn spec() -> Value {
    json!({"type":"function","name":"view","deferLoading":false,
        "description":"Read a compact Enterprise AI reference. Append /members or /messages to a chat. For More use the given path, revision and cursor. Repeat include as needed. Read-only.",
        "inputSchema":{"type":"object","required":["path"],"additionalProperties":false,
            "properties":{"path":{"type":"string","description":"The complete semantic URI, including any #text selection."},
                "include":{"type":"string","description":"Optional comma-separated extras. time for send/update times, links for related addresses and @ targets, inputs for sheet formulas and original values, meta for IDs and revisions, definition for full sem://assets/ contracts. Example: time,links."},
                "revision":{"type":"string","description":"Expected version of this object, when known."},
                "cursor":{"type":"string","description":"Opaque next value for this exact object."}}}})
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct Query {
    path: String,
    revision: Option<String>,
    cursor: Option<String>,
    #[serde(default)]
    include: Include,
}

impl Query {
    fn action(&self) -> Result<Value> {
        ensure!(
            crate::chat_input::object_path(&self.path),
            "Use the full sem:// path returned by the application."
        );
        if let Some(raw) = self.path.strip_prefix("sem://assets/") {
            ensure!(
                self.cursor.is_none() && self.revision.is_none(),
                "A catalog definition has no continuation. Read the definition by path."
            );
            let asset = percent_encoding::percent_decode_str(raw).decode_utf8()?;
            let show = if self.include.definition() {
                "full"
            } else {
                "summary"
            };
            return Ok(json!({"operation":"semantics.view","asset_path":asset,"show":show}));
        }
        ensure!(
            !self.include.definition(),
            "Only sem://assets/ supports definition."
        );
        let mut params = json!({"path":self.path});
        for (name, value) in [("revision", &self.revision), ("cursor", &self.cursor)] {
            if let Some(value) = value {
                ensure!(
                    !value.is_empty() && value.len() <= 512 && !value.contains(char::is_control),
                    "Invalid object revision or cursor."
                );
                params[name] = json!(value);
            }
        }
        Ok(json!({"operation":"action.function","asset_path":FUNCTION,"params":params}))
    }
}

fn mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("image/jpeg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("image/webp")
    } else {
        None
    }
}

fn failure(reason: &str) -> Value {
    json!({"success":false,"contentItems":[{"type":"inputText","text":reason}]})
}

fn project(data: Value, image: Option<Vec<u8>>, include: Include) -> Result<Value> {
    ensure!(
        data.to_string().len() <= 256 * 1024,
        "This object is too large. Request a smaller selection."
    );
    ensure!(
        data["path"]
            .as_str()
            .is_some_and(crate::chat_input::object_path)
            && data["type"].is_string(),
        "Invalid reference."
    );
    let text = reference_text::render_with(&data, include);
    ensure!(
        text.len() <= 256 * 1024,
        "This object is too large. Request a smaller selection."
    );
    let mut parts = vec![json!({"type":"inputText","text":text})];
    if let Some(bytes) = image {
        let Some(kind) = mime(&bytes) else {
            bail!("The attachment is not a supported raster image.")
        };
        let encoded = STANDARD.encode(bytes);
        parts.push(json!({"type":"inputImage","imageUrl":format!("data:{kind};base64,{encoded}")}));
    }
    Ok(json!({"success":true,"contentItems":parts}))
}

async fn read(broker: Arc<Broker>, context: Context, args: Value) -> Result<Value> {
    let Some(user) = context.user.as_deref().filter(|v| !v.is_empty()) else {
        bail!("Sign in to read objects.")
    };
    let query: Query = serde_json::from_value(args)
        .map_err(|_| anyhow::anyhow!("Expected path, optional revision, cursor and comma-separated include (time, links, inputs, meta, definition)."))?;
    let action = query.action()?;
    let is_catalog = action["operation"] == "semantics.view";
    let result = broker.execute(action, context.clone()).await;
    if result["ok"] == false {
        let reason = match result["status"].as_u64() {
            Some(403 | 404) => "This object is not available to your account.",
            Some(409) => {
                "The object or selection changed. Do not expand the selection. Reopen the referenced object or request a fresh reference."
            }
            Some(400 | 422) => {
                "Invalid reference or cursor. Use the exact path, revision and next value."
            }
            _ => {
                "The authorized object reader could not complete this request. Check the connection and authorization."
            }
        };
        bail!(reason)
    }
    if is_catalog {
        return project(
            json!({"type":"asset","path":query.path,"definition":result,"links":{},"next":null}),
            None,
            query.include,
        );
    }
    let mut data = result["data"].clone();
    ensure!(data["path"] == query.path, "Object identity mismatch.");
    if let Some(version) = query.revision {
        ensure!(
            data["revision"] == version,
            "The selected version is no longer available."
        );
    }
    let mut image = None;
    if data["type"] == "attachment" {
        let parts = query.path.split('/').collect::<Vec<_>>();
        let [
            "sem:",
            "",
            "messages",
            "chats",
            room,
            "messages",
            item,
            "attachment",
        ] = parts.as_slice()
        else {
            bail!("Unexpected attachment address.")
        };
        if let Some(map) = data.as_object_mut() {
            map.remove("downloadPath");
        }
        let file = data["name"]
            .as_str()
            .unwrap_or_default()
            .to_ascii_lowercase();
        if [".jpg", ".jpeg", ".png", ".webp", ".gif"]
            .iter()
            .any(|ext| file.ends_with(ext))
        {
            let size = data["size"]
                .as_u64()
                .and_then(|n| usize::try_from(n).ok())
                .unwrap_or_default();
            image = Some(broker.object_image(user, room, item, size).await?);
        }
    }
    project(data, image, query.include)
}

// Keep slow network I/O off the socket loop. The owner drops or aborts all
// outstanding requests on interrupt, turn completion and disconnect.
pub fn start(
    pending: &mut Pending,
    broker: Arc<Broker>,
    context: Context,
    request: &Value,
    active: bool,
) -> Option<Value> {
    let args = &request["params"];
    let error = if !active {
        Some("No active matching Enterprise AI turn.")
    } else if args["tool"] != "view" || !args["namespace"].is_null() {
        Some("Unknown dynamic tool.")
    } else if pending.len() >= LIMIT {
        Some("Too many simultaneous reads. Retry once an existing read completes.")
    } else {
        None
    };
    if let Some(error) = error {
        return Some(json!({"id":request["id"],"result":failure(error)}));
    }
    let id = request["id"].clone();
    let arguments = args["arguments"].clone();
    pending.spawn(async move {
        let result = match tokio::time::timeout(
            std::time::Duration::from_secs(40),
            read(broker, context, arguments),
        )
        .await
        {
            Ok(Ok(value)) => value,
            Ok(Err(err)) => failure(&err.to_string()),
            Err(_) => failure("The object read timed out. Try again."),
        };
        (id, result)
    });
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    fn action(input: Value) -> Result<Value> {
        serde_json::from_value::<Query>(input)?.action()
    }
    #[test]
    fn object_reads_use_a_fixed_action_and_catalog_reads_use_the_installed_reader() {
        let args =
            json!({"path":"sem://messages/chats/123/messages","revision":"3","cursor":"opaque"});
        assert_eq!(
            action(args.clone()).unwrap(),
            json!({"operation":"action.function","asset_path":FUNCTION,"params":args})
        );
        assert_eq!(
            action(json!({"path":"sem://assets/recruitment/tables/talent"})).unwrap(),
            json!({"operation":"semantics.view","asset_path":"recruitment/tables/talent","show":"summary"})
        );
        assert_eq!(
            action(json!({"path":"sem://assets/recruitment/tables/talent","include":"definition"}))
                .unwrap()["show"],
            "full"
        );
        assert_eq!(spec()["name"], "view");
        assert_eq!(spec()["inputSchema"]["additionalProperties"], false);
    }
    #[test]
    fn include_changes_only_the_reading_not_the_selected_address_or_authority() {
        let path = "sem://messages/chats/a/messages/b#text=1,4";
        let plain = json!({"path":path,"revision":"7"});
        let detailed = json!({"path":path,"revision":"7","include":"time,meta"});
        assert_eq!(
            action(plain.clone()).unwrap(),
            action(detailed.clone()).unwrap()
        );
        let data = json!({"type":"message","path":path,"text":"abc","sentAt":0,"author":"Sam","revision":"7"});
        let reading = |args| {
            let query: Query = serde_json::from_value(args).unwrap();
            project(data.clone(), None, query.include).unwrap()["contentItems"][0]["text"].clone()
        };
        assert_eq!(reading(plain), format!("{path}\nSam — abc"));
        assert_eq!(
            reading(detailed),
            format!("{path}\n1970-01-01 00:00 UTC  Sam — abc\nrevision  7")
        );
    }
    #[test]
    fn rejects_injected_impersonation_executable_paths_and_invalid_continuations() {
        for args in [
            json!({"path":"sem://messages/chats/a","user":"another"}),
            json!({"path":"sem://messages/chats/a","action":"send"}),
            json!({"path":"sem://messages/chats/a","include":"definition"}),
            json!({"path":"sem://messages/chats/a","include":"time,credentials"}),
            json!({"path":"sem://assets/recruitment/tables/a","cursor":"fake"}),
            json!({"path":"sem://assets/recruitment/%2e%2e/private"}),
            json!({"path":"sem://assets/recruitment/tables%2fprivate"}),
            json!({"path":"sem://messages/chats/a","cursor":"\n"}),
            json!({"path":"sem://messages/chats/a","revision":"x".repeat(513)}),
            json!({"path":"https://example.test/"}),
            json!({"path":"file:///private"}),
            json!({"path":"sem://assets/unknown/private"}),
        ] {
            assert!(action(args.clone()).is_err(), "{args}");
        }
    }
    #[test]
    fn binary_contents_are_native_parts_only() {
        let data = json!({"type":"attachment","name":"plot.png","path":"sem://messages/chats/c/messages/m/attachment"});
        let reply = project(
            data.clone(),
            Some(b"\x89PNG\r\n\x1a\n".to_vec()),
            Include::default(),
        )
        .unwrap();
        let parts = reply["contentItems"].as_array().unwrap();
        assert_eq!(
            parts[0],
            json!({"type":"inputText","text":"sem://messages/chats/c/messages/m/attachment\nattachment\nname  plot.png"})
        );
        assert_eq!(
            parts[1],
            json!({"type":"inputImage","imageUrl":"data:image/png;base64,iVBORw0KGgo="})
        );
        assert!(project(data.clone(), Some(b"<svg/>".to_vec()), Include::default()).is_err());
        assert_eq!(
            project(data, None, Include::default()).unwrap()["contentItems"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(
            project(
                json!({"text":"a".repeat(256*1024)}),
                None,
                Include::default()
            )
            .is_err()
        );
    }
}
