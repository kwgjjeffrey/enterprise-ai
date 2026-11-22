//! Native MCP tool endpoint. This is a tool process, never a harness adapter.
//! It uses the same private, tab-scoped broker channel as installed Skill actions.
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{path::PathBuf, time::Duration};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
const ALLOWED: &[&str] = &[
    "runtime.ping",
    "pages.list",
    "semantics.search",
    "semantics.view",
    "action.page",
    "action.function",
    "action.sql",
];
fn tools() -> Value {
    json!([
        {"name":"search_assets","description":"Search authorized ATS semantic assets.","inputSchema":{"type":"object","properties":{"query":{"type":"string"}},"required":["query"],"additionalProperties":false}},
        {"name":"view_asset","description":"Read an authorized semantic asset definition before invoking it.","inputSchema":{"type":"object","properties":{"asset_path":{"type":"string"}},"required":["asset_path"],"additionalProperties":false}},
        {"name":"execute","description":"Execute an ATS operation using its published definition. Read page state with operation action.page, asset_path, params:null and open:false. Never guess a contract.","inputSchema":{"type":"object","properties":{"action":{"type":"object","properties":{"operation":{"type":"string","enum":ALLOWED}},"required":["operation"]}},"required":["action"],"additionalProperties":false}}
    ])
}
async fn execute(name: &str, args: &Value) -> Result<Value> {
    let action = match name {
        "search_assets" => json!({"operation":"semantics.search","query":args["query"]}),
        "view_asset" => json!({"operation":"semantics.view","asset_path":args["asset_path"]}),
        "execute" => args["action"].clone(),
        _ => bail!("Unknown ATS tool"),
    };
    anyhow::ensure!(
        ALLOWED.contains(&action["operation"].as_str().unwrap_or("")),
        "Unsupported ATS operation"
    );
    let result = request(action.clone()).await?;
    let mut text = result.to_string();
    if let Some(record) = display_record(&action, &result) {
        text.push('\n');
        text.push_str(&record);
    }
    Ok(json!({"content":[{"type":"text","text":text}],"isError":result["ok"]==false}))
}
fn display_record(action: &Value, result: &Value) -> Option<String> {
    if result["ok"] != true {
        return None;
    }
    let (kind, record) = match action["operation"].as_str()? {
        "action.sql" => ("sql", json!({"sql":action["sql"],"data":result["data"]})),
        "action.page"
            if (action["open"] == true
                || action["params"].as_object().is_some_and(|p| !p.is_empty()))
                && result["asset_path"].is_string()
                && result["params"].is_object() =>
        {
            let mut data = json!({});
            for key in ["asset_path", "section", "params"] {
                if let Some(value) = result.get(key) {
                    data[key] = value.clone();
                }
            }
            ("page", json!({"data":data}))
        }
        _ => return None,
    };
    let payload = record
        .to_string()
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    Some(format!(
        "<display_to_user version=\"1\" type=\"{kind}\" id=\"{}\">{payload}</display_to_user>",
        super::random_id()
    ))
}
async fn request(action: Value) -> Result<Value> {
    let directory = PathBuf::from(
        std::env::var_os("ATS_PAGE_BRIDGE")
            .context("This tool requires its original ATS browser connection")?,
    );
    // There is no network fallback and no second application identity.
    let id = super::random_id();
    let mut file = tokio::fs::OpenOptions::new()
        .write(true)
        .truncate(true)
        .open(directory.join("request"))
        .await?;
    file.write_all(format!("{}\n", json!({"id":id,"action":action})).as_bytes())
        .await?;
    file.flush().await?;
    tokio::time::timeout(Duration::from_secs(185), async {
        loop {
            let bytes = tokio::fs::read(directory.join("reply")).await?;
            if bytes.ends_with(b"\n") {
                if let Ok(value) = serde_json::from_slice::<Value>(&bytes) {
                    if value["id"] == id {
                        return Ok(value["result"].clone());
                    }
                }
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
    })
    .await
    .context("ATS page reply timed out; read its state before retrying")?
}
pub async fn serve() -> Result<()> {
    let mut input = BufReader::new(tokio::io::stdin()).lines();
    let mut output = tokio::io::stdout();
    while let Some(line) = input.next_line().await? {
        let Ok(request) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if request.get("id").is_none() {
            continue;
        }
        let result = match request["method"].as_str() {
            Some("initialize") => Ok(
                json!({"protocolVersion":request["params"].get("protocolVersion").cloned().unwrap_or(json!("2024-11-05")),"capabilities":{"tools":{}},"serverInfo":{"name":"ats","version":env!("CARGO_PKG_VERSION")}}),
            ),
            Some("ping") => Ok(json!({})),
            Some("tools/list") => Ok(json!({"tools":tools()})),
            Some("tools/call") => {
                match execute(
                    request["params"]["name"].as_str().unwrap_or(""),
                    &request["params"]["arguments"],
                )
                .await
                {
                    Ok(result) => Ok(result),
                    Err(error) => Ok(
                        json!({"content":[{"type":"text","text":error.to_string()}],"isError":true}),
                    ),
                }
            }
            _ => Err(json!({"code":-32601,"message":"Method not found"})),
        };
        let mut reply = json!({"jsonrpc":"2.0","id":request["id"]});
        match result {
            Ok(value) => reply["result"] = value,
            Err(error) => reply["error"] = error,
        };
        output.write_all(format!("{reply}\n").as_bytes()).await?;
        output.flush().await?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn host_operations_are_rejected_before_any_channel_access() {
        assert!(
            execute(
                "execute",
                &json!({"action":{"operation":"host.shell","command":"arbitrary"}})
            )
            .await
            .unwrap_err()
            .to_string()
            .contains("Unsupported")
        );
    }
    #[test]
    fn sql_display_preserves_exact_numbers_and_escapes_payload() {
        let result: Value = serde_json::from_str(
            r#"{"ok":true,"data":{"rows":[[9007199254740993.123456789,"<x>"]]}}"#,
        )
        .unwrap();
        let record =
            display_record(&json!({"operation":"action.sql","sql":"SELECT 1"}), &result).unwrap();
        assert!(record.contains("9007199254740993.123456789"));
        assert!(record.contains("&lt;x&gt;"));
        assert!(record.contains("type=\"sql\""));
        assert!(
            display_record(
                &json!({"operation":"action.page","params":null,"open":false}),
                &json!({"ok":true})
            )
            .is_none()
        );
    }
}
