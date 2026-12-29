use serde_json::{Value, json};
use std::sync::LazyLock;

use crate::artifacts;

pub fn tool(id: &str, name: &str, args: Value, result: Option<Value>, failed: bool) -> Value {
    let mut part = json!({
        "type":"tool-call", "toolCallId":id, "toolName":name,
        "argsText":args.to_string(), "args":args
    });
    if let Some(result) = result {
        part["result"] = result;
        part["isError"] = json!(failed);
    }
    part
}

pub async fn message(item: &Value, completed: bool) -> Option<Value> {
    let id = item["id"].as_str()?;
    let kind = item["type"].as_str()?;
    let (name, args, result) = match kind {
        "userMessage" => {
            let parts = item["content"]
                .as_array()?
                .iter()
                .filter_map(|part| match part["type"].as_str() {
                    Some("text") => {
                        let mut text = json!({"type":"text","text":part["text"]});
                        if part["text_elements"]
                            .as_array()
                            .is_some_and(|v| !v.is_empty())
                        {
                            text["textElements"] = part["text_elements"].clone();
                        }
                        Some(text)
                    }
                    // Native mention items annotate links already present in the text.
                    Some("mention") => None,
                    Some("image") => {
                        Some(json!({"type":"image","image":part["url"],"filename":"Pasted image"}))
                    }
                    _ => None,
                })
                .collect::<Vec<_>>();
            return Some(json!({"id":id,"role":"user","content":parts}));
        }
        "agentMessage" if completed => {
            return Some(assistant(
                id,
                text_parts(item["text"].as_str().unwrap_or_default()).await,
            ));
        }
        "commandExecution" => (
            "Terminal command",
            json!({"command":item["command"],"cwd":item["cwd"]}),
            json!({"output":item["aggregatedOutput"], "exitCode":item["exitCode"]}),
        ),
        "fileChange" => (
            "File changes",
            json!({"paths":item["changes"].as_array()?.iter().map(|entry| &entry["path"]).collect::<Vec<_>>()}),
            json!({"status":item["status"]}),
        ),
        "imageView" => (
            "View image",
            json!({"path":item["path"]}),
            json!({"status":"completed"}),
        ),
        "imageGeneration" => (
            "Generate image",
            json!({"prompt":bounded(&item["revisedPrompt"])}),
            json!({"status":item["status"],"path":item["savedPath"],"failure":item["failure"]}),
        ),
        // The model receives the object through contentItems. The chat inspector
        // only needs the request and its status, never a second image or transcript.
        "dynamicToolCall" if item["tool"] == "view" => (
            "view",
            item["arguments"].clone(),
            json!({"status":item["status"],"success":item["success"]}),
        ),
        "mcpToolCall" | "dynamicToolCall" | "collabAgentToolCall" => (
            item["tool"].as_str().unwrap_or(kind),
            if item["arguments"].is_object() {
                item["arguments"].clone()
            } else {
                json!({"arguments":item["arguments"]})
            },
            json!({"status":item["status"],"output":item["result"],"error":item["error"]}),
        ),
        "webSearch" => (
            "Web search",
            json!({"query":item["query"]}),
            json!({"action":item["action"]}),
        ),
        _ => return None,
    };
    let failed = matches!(
        item["status"].as_str(),
        Some("failed" | "declined" | "error")
    );
    let mut parts = vec![tool(id, name, args, completed.then_some(result), failed)];
    if completed {
        match kind {
            "imageGeneration" => parts.extend(artifacts::generated_image(item)),
            "imageView" => {
                if let Some(path) = item["path"].as_str() {
                    parts.extend(artifacts::local_file(path).await);
                }
            }
            "fileChange" if !failed => {
                if let Some(changes) = item["changes"].as_array() {
                    for path in changes.iter().filter_map(|entry| entry["path"].as_str()) {
                        parts.extend(artifacts::local_file(path).await);
                    }
                }
            }
            _ => {}
        }
    }
    Some(assistant(id, parts))
}

pub async fn text_parts(text: &str) -> Vec<Value> {
    static LOCAL_LINK: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"!?\[[^\]\r\n]*\]\((?:<([^>\r\n]+)>|([^\s)]+))\)").unwrap()
    });
    let mut output = String::new();
    let mut files = Vec::new();
    let mut written = 0;
    for link in LOCAL_LINK.captures_iter(text) {
        let reference = link.get(1).or_else(|| link.get(2)).unwrap().as_str();
        if reference.contains("://") && !reference.starts_with("file://") {
            continue;
        }
        let reference = reference.strip_prefix("file://").unwrap_or(reference);
        if let Some(file) = artifacts::local_file(reference).await {
            let whole = link.get(0).unwrap();
            output.push_str(&text[written..whole.start()]);
            written = whole.end();
            if !files.contains(&file) {
                files.push(file);
            }
        }
    }
    output.push_str(&text[written..]);
    let mut parts = vec![json!({"type":"text","text":output})];
    parts.extend(files);
    parts
}

pub fn assistant(id: &str, parts: Vec<Value>) -> Value {
    json!({"id":id,"role":"assistant","content":parts})
}

pub fn bounded(value: &Value) -> String {
    let text = value.as_str().map(str::to_owned).unwrap_or_else(|| {
        if value.is_null() {
            String::new()
        } else {
            value.to_string()
        }
    });
    text.chars().take(12_000).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn tool_output_is_preserved_for_live_and_historical_rendering() {
        let output = format!("{}\n<display_to_user version=\"1\" />", "x".repeat(20_000));
        let item = json!({"id":"command","type":"commandExecution","aggregatedOutput":output});
        let message = message(&item, true).await.unwrap();
        assert_eq!(message["content"][0]["result"]["output"], output);
        let result = json!({"content":[{"type":"text","text":output}]});
        let item =
            json!({"id":"tool","type":"mcpToolCall","tool":"read","arguments":{},"result":result});
        let message = super::message(&item, true).await.unwrap();
        assert_eq!(message["content"][0]["result"]["output"], result);
    }
    #[tokio::test]
    async fn history_preserves_links_without_echoing_dynamic_images() {
        let range =
            json!({"byteRange":{"start":3,"end":26},"placeholder":"[A](sem://docs/docs/a)"});
        let item = json!({"id":"u","type":"userMessage","content":[{"type":"text","text":"好[A](sem://docs/docs/a)","text_elements":[range]},{"type":"mention","name":"A","path":"sem://docs/docs/a"}]});
        let reply = message(&item, true).await.unwrap();
        assert_eq!(reply["content"][0]["textElements"][0], range);
        assert_eq!(reply["content"].as_array().unwrap().len(), 1);
        let call = json!({"type":"dynamicToolCall","tool":"view","id":"v","status":"completed","success":true,"arguments":{"path":"sem://messages/chats/test"},"result":"data:image/png;base64,PRIVATE","contentItems":[{"type":"inputImage","imageUrl":"PRIVATE"}]});
        let row = message(&call, true).await.unwrap();
        assert!(!row.to_string().contains("PRIVATE"));
        assert_eq!(row["content"][0]["result"]["success"], true);
    }
    #[tokio::test]
    async fn user_history_keeps_native_images_and_text() {
        let url = "data:image/png;base64,iVBORw0KGgo=";
        let item = json!({"id":"history-image","type":"userMessage","content":[{"type":"text","text":"Look"},{"type":"image","url":url}]});
        let message = message(&item, true).await.unwrap();
        assert_eq!(message["content"][0]["text"], "Look");
        assert_eq!(message["content"][1]["image"], url);
    }
}
