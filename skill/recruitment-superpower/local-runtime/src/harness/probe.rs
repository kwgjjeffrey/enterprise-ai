//! Explicit local acceptance probe using exactly the production Rust adapters.
use super::Client;
use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::time::Duration;
async fn until(client: &mut Client, kind: &str, events: &mut Vec<Value>) -> Result<Value> {
    tokio::time::timeout(Duration::from_secs(180), async {
        while let Some(event) = client.events.recv().await {
            let found = event["type"] == kind;
            let failed = matches!(
                event["type"].as_str(),
                Some("error" | "historyError" | "listError")
            );
            events.push(event.clone());
            anyhow::ensure!(
                !failed,
                "{}",
                event["message"].as_str().unwrap_or("Native probe failed")
            );
            if found {
                return Ok(event);
            }
        }
        anyhow::bail!("Native adapter exited")
    })
    .await
    .context("Native probe timed out")?
}
async fn command(client: &Client, value: Value) -> Result<()> {
    client
        .commands
        .send(value)
        .await
        .context("Native probe command channel closed")
}
async fn history(client: &mut Client, sid: &str) -> Result<Value> {
    command(client, json!({"type":"read","threadId":sid})).await?;
    let mut events = Vec::new();
    until(client, "historyDone", &mut events).await?;
    let mut rows = std::collections::HashMap::new();
    for event in events {
        if event["type"] == "historyItem" {
            rows.insert(event["message"]["id"].to_string(), event["message"].clone());
        }
    }
    let mut hello = 0;
    let mut assistant = 0;
    for row in rows.values() {
        let text = row["content"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|p| p["text"].as_str())
            .collect::<String>();
        if row["role"] == "user" && text == "hello" {
            hello += 1;
        }
        if row["role"] == "assistant" && !text.trim().is_empty() {
            assistant += 1;
        }
    }
    Ok(
        json!({"complete":true,"messageCount":rows.len(),"helloCount":hello,"assistantTextCount":assistant}),
    )
}
pub async fn run(agent: &str, send_hello: bool) -> Result<()> {
    let pages = crate::channel::SkillChannel::new()?;
    let mut client = Client::start(agent, pages.directory()).await?;
    let mut events = Vec::new();
    let result=async{
        let ready=until(&mut client,"ready",&mut events).await?;
        command(&client,json!({"type":"list"})).await?;let list=until(&mut client,"threads",&mut events).await?;
        if !send_hello{return Ok(json!({"agent":agent,"accepted":false,"ready":ready,"sessionCount":list["threads"].as_array().map(Vec::len)}));}
        if agent=="workbuddy"{tokio::time::sleep(Duration::from_secs(40)).await;}
        command(&client,json!({"type":"send","text":"hello","images":[]})).await?;
        let thread=until(&mut client,"thread",&mut events).await?;let sid=thread["id"].as_str().context("Missing native conversation ID")?.to_owned();
        until(&mut client,"done",&mut events).await?;
        let first=history(&mut client,&sid).await?;anyhow::ensure!(first["helloCount"]==1&&first["assistantTextCount"].as_u64().unwrap_or(0)>=1,"First native exchange was not persisted");
        command(&client,json!({"type":"send","threadId":sid,"text":"hello","images":[]})).await?;until(&mut client,"done",&mut events).await?;
        let second=history(&mut client,&sid).await?;anyhow::ensure!(second["helloCount"]==2&&second["assistantTextCount"].as_u64().unwrap_or(0)>=2,"Native continuation was not persisted");
        Ok(json!({"agent":agent,"accepted":false,"ready":ready,"sessionId":sid,"history":second,"idleSecondsBeforeSend":if agent=="workbuddy"{40}else{0}}))
    }.await;
    client.close().await;
    let mut result: Value = result?;
    if let Some(sid) = result["sessionId"].as_str().map(str::to_owned) {
        let mut client = Client::start(agent, pages.directory()).await?;
        let restored = async {
            let mut events = Vec::new();
            until(&mut client, "ready", &mut events).await?;
            command(&client, json!({"type":"list"})).await?;
            let list = until(&mut client, "threads", &mut events).await?;
            anyhow::ensure!(
                list["threads"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|row| row["id"] == sid),
                "Native session was missing after reconnect"
            );
            let history = history(&mut client, &sid).await?;
            anyhow::ensure!(
                history["helloCount"] == 2
                    && history["assistantTextCount"].as_u64().unwrap_or(0) >= 2,
                "Native history was incomplete after reconnect"
            );
            Ok::<_, anyhow::Error>(history)
        }
        .await;
        client.close().await;
        result["reconnectedHistory"] = restored?;
        result["accepted"] = json!(true);
    }
    println!("{}", serde_json::to_string_pretty(&result)?);
    Ok(())
}
