use super::server::Server;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};

impl Server {
    // chat_input has already checked type, signature, file count and decoded size.
    // Only Orca issues paths. The browser cannot supply a local image path.
    pub(super) async fn upload(&self, sid: &str, image: &Value) -> Result<Value> {
        let (header, data) = image["url"]
            .as_str()
            .and_then(|s| s.split_once(','))
            .context("Missing image")?;
        let ext = header
            .strip_prefix("data:image/")
            .and_then(|s| s.strip_suffix(";base64"))
            .context("Invalid image type")?;
        ensure!(
            matches!(ext, "png" | "jpeg" | "gif" | "webp") && data.is_ascii(),
            "Unsupported image"
        );
        let bytes = data.len() / 4 * 3 - data.bytes().rev().take_while(|&b| b == b'=').count();
        let upload = self
            .call(
                "agentSessionAttachment.uploadStart",
                json!({"sessionId":sid,"name":format!("image.{ext}"),"byteLength":bytes}),
            )
            .await?;
        let id = upload["uploadId"]
            .as_str()
            .context("Missing Orca upload ID")?;
        let result = async {
            const SIZE:usize=512*1024;
            for (index,chunk) in data.as_bytes().chunks(SIZE).enumerate(){
                self.call("agentSessionAttachment.uploadAppend", json!({"uploadId":id,"offset":index*SIZE/4*3,"contentBase64":std::str::from_utf8(chunk)?})).await?;
            }
            let info=self.call("agentSessionAttachment.uploadCommit",json!({"uploadId":id})).await?;
            Ok(json!({"type":"image-ref","path":info["path"].as_str().context("Missing Orca attachment")?}))
        }.await;
        if result.is_err() {
            let _ = self
                .call("agentSessionAttachment.uploadAbort", json!({"uploadId":id}))
                .await;
        }
        result
    }

    async fn image(&self, block: &Value) -> Option<Value> {
        if let Some(path) = block["path"].as_str() {
            // Use Orca's attachment store for native previews. Local file paths
            // outside that store always go through our existing artifact scope.
            if let Ok(info) = self
                .call("agentSessionAttachment.read", json!({"path":path}))
                .await
                && info["isImage"] == true
                && let Some(image) = crate::artifacts::generated_image(
                    &json!({"result":info["content"],"savedPath":path}),
                )
            {
                return Some(image);
            }
            return crate::artifacts::local_file(path).await;
        }
        let (header, data) = block["url"].as_str()?.split_once(',')?;
        if !header.starts_with("data:image/") {
            return None;
        }
        crate::artifacts::generated_image(&json!({"result":data}))
    }

    pub(super) async fn message(&self, item: &Value, history: bool) -> Option<Value> {
        let id = item["itemId"].as_str()?;
        let body = &item["body"];
        match body["kind"].as_str()? {
            "message" => {
                let role = body["role"].as_str()?;
                if role != "assistant" && !(role == "user" && history) {
                    return None;
                }
                let mut parts = Vec::new();
                for block in body["blocks"].as_array()? {
                    match block["type"].as_str() {
                        Some("text") if block["text"].is_string() => {
                            parts.push(json!({"type":"text","text":block["text"]}))
                        }
                        Some("image-ref") => parts.push(self.image(block).await.unwrap_or_else(
                            || json!({"type":"text","text":"[Image unavailable]"}),
                        )),
                        _ => {}
                    }
                }
                (!parts.is_empty()).then(|| json!({"id":id,"role":role,"content":parts}))
            }
            "tool-call" => Some(tool(id, body)),
            _ => None, // Never render private reasoning, internal events or prompts as replies.
        }
    }
}

fn tool(id: &str, body: &Value) -> Value {
    let args = body["input"].as_object().cloned().unwrap_or_default();
    let mut part = json!({"type":"tool-call","toolCallId":body["callId"].as_str().unwrap_or(id),
        "toolName":body["name"].as_str().unwrap_or("Orca tool"),"args":args,"argsText":Value::Object(args).to_string()});
    if matches!(
        body["state"].as_str(),
        Some("completed" | "failed" | "cancelled" | "interrupted")
    ) {
        let output = &body["output"];
        part["result"] = json!({"output":output.get("head").unwrap_or(output),"exitCode":body["exitCode"],"truncated":output["truncated"]});
        part["isError"] = json!(
            body["state"] != "completed" || body["exitCode"].as_i64().is_some_and(|code| code != 0)
        );
    }
    json!({"id":id,"role":"assistant","content":[part]})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn tool_result_replaces_live_tool() {
        let mut body =
            json!({"name":"shell","callId":"k","state":"running","input":{"command":"pwd"}});
        let live = tool("same", &body);
        assert!(live["content"][0]["result"].is_null());
        body["state"] = json!("completed");
        body["output"] = json!({"head":"work"});
        let done = tool("same", &body);
        assert_eq!(live["id"], done["id"]);
        assert_eq!(done["content"][0]["result"]["output"], "work");
    }
}
