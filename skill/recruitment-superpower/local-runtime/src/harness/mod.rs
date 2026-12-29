//! In-process provider adapters: one ATS daemon, native local transports.
mod acp;
mod myflicker;
pub(crate) mod orca;
mod probe;
mod workbuddy;

use acp::{Http, Rpc};
use anyhow::{Context, Result};
pub use probe::run as probe;
use serde_json::{Value, json};
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    sync::Arc,
};
use tokio::sync::{Mutex, mpsc};

pub fn random_id() -> String {
    use ring::rand::SecureRandom;
    let mut bytes = [0; 16];
    ring::rand::SystemRandom::new()
        .fill(&mut bytes)
        .expect("system random");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
fn identifier(value: &Value) -> Result<String> {
    let s = value.as_str().unwrap_or("");
    anyhow::ensure!(
        !s.is_empty()
            && s.len() <= 128
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b":_-".contains(&b)),
        "Invalid native conversation ID"
    );
    Ok(s.to_owned())
}

pub struct Client {
    pub commands: mpsc::Sender<Value>,
    pub events: mpsc::Receiver<Value>,
    task: Option<tokio::task::JoinHandle<()>>,
}
impl Client {
    pub async fn start(agent: &str, page_dir: &Path) -> Result<Self> {
        if agent == "orca" {
            return orca::start(page_dir).await;
        }
        anyhow::ensure!(matches!(agent, "myflicker" | "workbuddy"), "Unknown Agent");
        let workspace = crate::artifacts::output_dir().join(agent);
        tokio::fs::create_dir_all(&workspace).await?;
        let instructions = crate::agent_context::instructions().await?;
        let (notify_tx, mut notifications) = mpsc::channel(128);
        let (rpc, http, desktop) = if agent == "myflicker" {
            (
                Rpc::stdio(
                    myflicker::command(&workspace, &instructions, page_dir)?,
                    notify_tx,
                )
                .await?,
                None,
                None,
            )
        } else {
            let (rpc, http, desktop) =
                workbuddy::Desktop::start(&workspace, &instructions, page_dir, notify_tx).await?;
            (rpc, Some(http), Some(desktop))
        };
        let (events_tx, events) = mpsc::channel(128);
        let (commands, mut actions) = mpsc::channel::<Value>(32);
        let adapter = Arc::new(Adapter {
            agent: agent.to_owned(),
            workspace,
            page_dir: page_dir.to_owned(),
            rpc,
            http,
            desktop,
            state: Mutex::new(State::default()),
            operation: Mutex::new(()),
            events: events_tx,
        });
        let owner = adapter.clone();
        let task = tokio::spawn(async move {
            // Dispatch notifications concurrently with requests, including history
            // replay emitted before session/load's response.
            let updater = tokio::spawn(async move {
                while let Some(event) = notifications.recv().await {
                    owner.notification(event).await;
                }
            });
            let connected = adapter.connect().await;
            if let Err(error) = connected {
                adapter
                    .emit(json!({"type":"error","message":error.to_string()}))
                    .await;
            } else {
                let mut operations = tokio::task::JoinSet::new();
                loop {
                    tokio::select! {
                        action=actions.recv()=>{let Some(action)=action else{break;};let owner=adapter.clone();operations.spawn(async move{owner.action(action).await;});}
                        Some(_)=operations.join_next(),if !operations.is_empty()=>{}
                    }
                }
                operations.abort_all();
                while operations.join_next().await.is_some() {}
            }
            updater.abort();
            // Stop the owned native worker before deleting its ACP connection.
            // WorkBuddy can hold DELETE open while its SSE streams are alive;
            // doing that first lets a short-lived probe exit before session.kill.
            if let Some(desktop) = &adapter.desktop
                && let Err(error) = desktop.close().await
            {
                eprintln!("ATS owned WorkBuddy cleanup: {error}");
            }
            adapter.rpc.close().await;
        });
        Ok(Self {
            commands,
            events,
            task: Some(task),
        })
    }
    pub async fn close(mut self) {
        drop(self.commands);
        if let Some(task) = self.task.take() {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(15), task).await;
        }
    }
}
struct Adapter {
    agent: String,
    workspace: PathBuf,
    page_dir: PathBuf,
    rpc: Arc<Rpc>,
    http: Option<Http>,
    desktop: Option<Arc<workbuddy::Desktop>>,
    state: Mutex<State>,
    operation: Mutex<()>,
    events: mpsc::Sender<Value>,
}
#[derive(Default)]
struct State {
    known: HashSet<String>,
    current: Option<String>,
    history: Option<String>,
    entry: Option<Value>,
    parts: Vec<Value>,
    tools: HashMap<String, Value>,
    count: u64,
    images: bool,
}
impl State {
    fn reset(&mut self) {
        self.entry = None;
        self.parts.clear();
        self.tools.clear();
    }
}
impl Adapter {
    async fn emit(&self, value: Value) {
        let _ = self.events.send(value).await;
    }
    async fn ready(&self, authenticated: bool, can_send: bool) {
        let images = self.state.lock().await.images;
        self.emit(json!({"type":"ready","agent":self.agent,"authenticated":authenticated,"canSend":can_send,"imageInput":images,"pageBridge":true})).await;
    }
    async fn connect(&self) -> Result<()> {
        let init=self.rpc.request("initialize",json!({"protocolVersion":1,"clientInfo":{"name":"ats_workspace","version":env!("CARGO_PKG_VERSION")},"clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false}}),35).await?;
        let caps = &init["agentCapabilities"];
        self.state.lock().await.images = caps["promptCapabilities"]["image"] == true;
        if self.agent == "myflicker" {
            anyhow::ensure!(
                caps["loadSession"] == true && caps["sessionCapabilities"].get("list").is_some(),
                "Update MyFlicker: native session listing and history loading are required"
            );
        }
        if let Some(http) = &self.http {
            let status = http
                .json("/api/v1/auth/account/status", reqwest::Method::GET, None)
                .await?;
            let data = status.get("data").unwrap_or(&status);
            let authenticated = data["authenticated"] == true || data["isAuthenticated"] == true;
            anyhow::ensure!(
                authenticated,
                "Sign in through the WorkBuddy desktop account menu, then reconnect"
            );
            let info = self
                .rpc
                .request("_codebuddy.ai/getUserInfo", json!({}), 10)
                .await?;
            anyhow::ensure!(
                info["userInfo"]["accessToken"]
                    .as_str()
                    .or(info["userInfo"]["token"].as_str())
                    .is_some_and(|s| !s.is_empty()),
                "WorkBuddy did not provide its saved sign-in to this owned runtime"
            );
        }
        self.ready(true, true).await;
        Ok(())
    }
    async fn list(&self) -> Result<()> {
        let mut rows = Vec::new();
        if let Some(http) = &self.http {
            let query = url::form_urlencoded::Serializer::new(String::new())
                .append_pair("cwd", &self.workspace.to_string_lossy())
                .finish();
            let data = http
                .json(
                    &format!("/api/v1/sessions?{query}"),
                    reqwest::Method::GET,
                    None,
                )
                .await?;
            let data = data.get("data").unwrap_or(&data);
            for row in data["sessions"].as_array().into_iter().flatten() {
                if Path::new(row["cwd"].as_str().unwrap_or("")) == self.workspace {
                    rows.push(json!({"id":identifier(&row["id"])? ,"title":row["name"].as_str().unwrap_or("New chat")}));
                }
            }
        } else {
            let mut cursor = Value::Null;
            let mut seen = HashSet::new();
            loop {
                let mut params = json!({"cwd":self.workspace});
                if !cursor.is_null() {
                    params["cursor"] = cursor.clone();
                }
                let data = self.rpc.request("session/list", params, 35).await?;
                for row in data["sessions"].as_array().into_iter().flatten() {
                    if Path::new(row["cwd"].as_str().unwrap_or("")) == self.workspace {
                        rows.push(json!({"id":identifier(&row["sessionId"])? ,"title":row["title"].as_str().unwrap_or("New chat")}));
                    }
                }
                cursor = data["nextCursor"].clone();
                if cursor.is_null() || cursor == "" {
                    break;
                }
                anyhow::ensure!(
                    seen.insert(cursor.to_string()),
                    "Invalid native session cursor"
                );
            }
        }
        {
            let mut state = self.state.lock().await;
            let current = state.current.clone().filter(|id| state.known.contains(id));
            state.known = rows
                .iter()
                .filter_map(|r| r["id"].as_str().map(str::to_owned))
                .collect();
            if let Some(current) = current {
                state.known.insert(current);
            }
        }
        self.emit(json!({"type":"threads","threads":rows})).await;
        Ok(())
    }
    async fn load(&self, sid: &str, history: bool) -> Result<()> {
        {
            let mut s = self.state.lock().await;
            anyhow::ensure!(
                s.known.contains(sid),
                "This ATS conversation could not be found"
            );
            s.current = Some(sid.to_owned());
            s.history = Some(sid.to_owned());
            s.reset();
        }
        let result = self
            .rpc
            .request(
                "session/load",
                json!({"cwd":self.workspace,"sessionId":sid,"mcpServers":json!([])}),
                60,
            )
            .await;
        {
            let mut s = self.state.lock().await;
            s.history = None;
            s.reset();
        }
        result?;
        if history {
            self.emit(json!({"type":"historyDone","threadId":sid}))
                .await;
        }
        Ok(())
    }
    async fn send(&self, action: &Value) -> Result<()> {
        let sid = if let Some(sid) = action["threadId"].as_str() {
            let (current, known) = {
                let s = self.state.lock().await;
                (s.current.as_deref() == Some(sid), s.known.contains(sid))
            };
            anyhow::ensure!(known, "This ATS conversation could not be found");
            if !current {
                self.load(sid, false).await?;
            }
            sid.to_owned()
        } else {
            let result = self
                .rpc
                .request(
                    "session/new",
                    json!({"cwd":self.workspace,"mcpServers":json!([])}),
                    60,
                )
                .await?;
            let sid = identifier(&result["sessionId"])?;
            let mut s = self.state.lock().await;
            s.current = Some(sid.clone());
            s.known.insert(sid.clone());
            sid
        };
        self.state.lock().await.reset();
        self.emit(json!({"type":"thread","id":sid})).await;
        let mut prompt = vec![json!({"type":"text","text":action["text"].as_str().unwrap_or("")})];
        for image in action["images"].as_array().into_iter().flatten() {
            anyhow::ensure!(
                self.state.lock().await.images,
                "This native Agent does not support images"
            );
            let (header, data) = image["url"]
                .as_str()
                .unwrap_or("")
                .split_once(',')
                .context("Invalid image input")?;
            prompt.push(json!({"type":"image","mimeType":header.trim_start_matches("data:").split(';').next(),"data":data}));
        }
        // Exactly one request. A timeout or connection loss must never replay it.
        let result = self
            .rpc
            .request(
                "session/prompt",
                json!({"sessionId":sid,"prompt":prompt}),
                1800,
            )
            .await?;
        anyhow::ensure!(
            result["stopReason"] != "refusal"
                && result["_meta"]["codebuddy.ai/errorMessage"].is_null(),
            "Native Agent could not complete this turn. Check the conversation and tool results before retrying."
        );
        self.emit(json!({"type":"done","status":if result["stopReason"]=="cancelled"{"interrupted"}else{"completed"}})).await;
        Ok(())
    }
    async fn action(&self, action: Value) {
        let kind = action["type"].as_str().unwrap_or("");
        let _operation = if matches!(kind, "send" | "read") {
            Some(self.operation.lock().await)
        } else {
            None
        };
        let result = match kind {
            "list" => self.list().await,
            "read" => {
                self.load(action["threadId"].as_str().unwrap_or(""), true)
                    .await
            }
            "send" => self.send(&action).await,
            "stop" => {
                let sid = self.state.lock().await.current.clone();
                if let Some(sid) = sid {
                    self.rpc.write(json!({"jsonrpc":"2.0","method":"session/cancel","params":{"sessionId":sid}})).await
                } else {
                    Ok(())
                }
            }
            "authenticate" => Err(anyhow::anyhow!(
                "Sign in through the native {} terminal or desktop, then reconnect. ATS preserves its saved login.",
                self.agent
            )),
            _ => Ok(()),
        };
        if let Err(error) = result {
            let event = match kind {
                "list" => "listError",
                "read" => "historyError",
                "stop" => "stopFailed",
                "authenticate" => "notice",
                _ => "error",
            };
            self.emit(
                json!({"type":event,"message":error.to_string(),"threadId":action["threadId"]}),
            )
            .await;
        }
    }
    async fn notification(&self, event: Value) {
        if event.get("method").is_none() && event.get("id").is_some() {
            self.rpc.resolve(event).await;
            return;
        }
        if event["disconnected"] == true {
            self.ready(true, false).await;
            self.emit(json!({"type":"notice","message":"Agent disconnected. Reconnect and read the conversation before sending again."})).await;
            return;
        }
        if event.get("id").is_some() {
            let reply = if event["method"] == "session/request_permission" {
                let params = &event["params"];
                let option = params["options"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .find(|option| option["kind"] == "allow_once");
                // MyFlicker sends the arguments in tool_call, then requests
                // permission using only that call's ID. Resolve the original
                // arguments within the current session before authorizing it.
                let state = self.state.lock().await;
                let permitted = state.permission_input(params).is_some_and(|input| {
                    crate::agent_context::skill_permission(input, &self.page_dir)
                });
                drop(state);
                if permitted {
                    if let Some(option) = option {
                        json!({"result":{"outcome":{"outcome":"selected","optionId":option["optionId"]}}})
                    } else {
                        json!({"result":{"outcome":{"outcome":"cancelled"}}})
                    }
                } else {
                    json!({"result":{"outcome":{"outcome":"cancelled"}}})
                }
            } else {
                json!({"error":{"code":-32601,"message":"Host operation unavailable"}})
            };
            let mut reply = reply;
            reply["jsonrpc"] = json!("2.0");
            reply["id"] = event["id"].clone();
            let _ = self.rpc.write(reply).await;
            return;
        }
        if event["method"] != "session/update" {
            return;
        }
        let mut s = self.state.lock().await;
        if event["params"]["sessionId"].as_str() != s.current.as_deref() {
            return;
        }
        let mut update = event["params"]["update"].clone();
        if self.agent == "myflicker"
            && update["sessionUpdate"] == "tool_call"
            && update.get("rawInput").is_none()
            && let Some(input) = myflicker::tool_input(&update)
        {
            update["rawInput"] = input;
        }
        if let Some(message) = s.update(&update) {
            let output = if let Some(sid) = &s.history {
                json!({"type":"historyItem","threadId":sid,"message":message})
            } else {
                json!({"type":"message","message":message})
            };
            drop(s);
            self.emit(output).await;
        }
    }
}
impl State {
    fn permission_input<'a>(&'a self, params: &'a Value) -> Option<&'a Value> {
        if params["sessionId"].as_str() != self.current.as_deref() {
            return None;
        }
        let call = &params["toolCall"];
        self.tools
            .get(call["toolCallId"].as_str()?)
            .and_then(|tool| tool.get("rawInput"))
            .or_else(|| call.get("rawInput"))
    }
    fn update(&mut self, update: &Value) -> Option<Value> {
        match update["sessionUpdate"].as_str()? {
            "user_message_chunk" | "agent_message_chunk" => {
                let role = if update["sessionUpdate"] == "user_message_chunk" {
                    "user"
                } else {
                    "assistant"
                };
                if self.entry.as_ref().is_none_or(|e| e["role"] != role) {
                    self.count += 1;
                    self.parts.clear();
                    self.entry = Some(
                        json!({"id":format!("{}:message:{}",self.current.as_deref().unwrap_or(""),self.count),"role":role}),
                    );
                }
                let part = &update["content"];
                if part["type"] == "text" {
                    let text = part["text"].as_str().unwrap_or("");
                    if self.parts.last().is_some_and(|p| p["type"] == "text") {
                        let last = self.parts.last_mut().unwrap();
                        last["text"] =
                            json!(format!("{}{text}", last["text"].as_str().unwrap_or("")));
                    } else {
                        self.parts.push(json!({"type":"text","text":text}));
                    }
                } else if part["type"] == "image"
                    && matches!(
                        part["mimeType"].as_str(),
                        Some("image/png" | "image/jpeg" | "image/gif" | "image/webp")
                    )
                {
                    self.parts.push(json!({"type":"image","image":format!("data:{};base64,{}",part["mimeType"].as_str()?,part["data"].as_str()?)}));
                }
                if self.parts.is_empty() || (role == "user" && self.history.is_none()) {
                    return None;
                }
                let mut entry = self.entry.clone()?;
                entry["content"] = json!(self.parts);
                Some(entry)
            }
            "tool_call" | "tool_call_update" => {
                self.entry = None;
                let id = identifier(&update["toolCallId"]).ok()?;
                let tool = self.tools.entry(id.clone()).or_insert(json!({}));
                for (key, value) in update.as_object()? {
                    tool[key] = value.clone();
                }
                let status = tool["status"].as_str().unwrap_or("");
                let args = tool.get("rawInput").cloned().unwrap_or(json!({}));
                let mut part = json!({"type":"tool-call","toolCallId":id,"toolName":tool["title"].as_str().unwrap_or("Agent tool"),"args":args,"argsText":args.to_string()});
                if matches!(status, "completed" | "failed") {
                    part["result"] = json!({"output":tool.get("rawOutput").or(tool.get("content")).cloned().unwrap_or(json!([]))});
                    part["isError"] = json!(status == "failed");
                }
                Some(json!({"id":id,"role":"assistant","content":[part]}))
            }
            _ => None, // Thought chunks are never visible answers.
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn permission_uses_announced_arguments_and_rejects_other_sessions() {
        let mut state = State {
            current: Some("native-session".into()),
            ..Default::default()
        };
        state.update(&json!({"sessionUpdate":"tool_call","toolCallId":"call-1","rawInput":{"command":"original"},"status":"in_progress"}));
        let mut params = json!({"sessionId":"native-session","toolCall":{"toolCallId":"call-1"}});
        assert_eq!(
            state.permission_input(&params).unwrap()["command"],
            "original"
        );
        params["toolCall"]["rawInput"] = json!({"command":"replacement"});
        assert_eq!(
            state.permission_input(&params).unwrap()["command"],
            "original"
        );
        params["sessionId"] = json!("other-session");
        assert!(state.permission_input(&params).is_none());
        state.reset();
        params = json!({"sessionId":"native-session","toolCall":{"toolCallId":"call-1"}});
        assert!(state.permission_input(&params).is_none());
    }
    #[test]
    fn native_replay_merges_text_and_tool_updates_without_exposing_thoughts() {
        let mut state = State {
            current: Some("native-session".into()),
            history: Some("native-session".into()),
            ..Default::default()
        };
        assert!(state.update(&json!({"sessionUpdate":"agent_thought_chunk","content":{"type":"text","text":"private"}})).is_none());
        let user=state.update(&json!({"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"hello"}})).unwrap();
        assert_eq!(user["role"], "user");
        let first=state.update(&json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":"Hi"}})).unwrap();
        let second=state.update(&json!({"sessionUpdate":"agent_message_chunk","content":{"type":"text","text":" there"}})).unwrap();
        assert_eq!(first["id"], second["id"]);
        assert_eq!(second["content"][0]["text"], "Hi there");
        let call=state.update(&json!({"sessionUpdate":"tool_call","toolCallId":"native-tool","title":"ATS query","rawInput":{"sql":"SELECT 1"},"status":"in_progress"})).unwrap();
        let result=state.update(&json!({"sessionUpdate":"tool_call_update","toolCallId":"native-tool","rawOutput":{"ok":true},"status":"completed"})).unwrap();
        assert_eq!(call["id"], result["id"]);
        assert_eq!(result["content"][0]["args"]["sql"], "SELECT 1");
        assert_eq!(result["content"][0]["result"]["output"]["ok"], true);
    }
    #[test]
    fn native_ids_reject_paths_and_protocol_injection() {
        for bad in ["../other", "x\nrequest", "", &"x".repeat(129)] {
            assert!(identifier(&json!(bad)).is_err());
        }
        assert!(identifier(&json!("native-session:123_abc")).is_ok());
    }
}
