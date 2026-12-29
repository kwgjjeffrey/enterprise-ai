use crate::{artifacts, chat::Action, items, runtime};
use anyhow::{Context, Result, bail};
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::process::Stdio;
use tokio::{
    io::AsyncWriteExt,
    process::{ChildStdin, Command},
};

const INITIALIZE: u64 = 1;
const ACCOUNT: u64 = 2;
const THREAD: u64 = 3;
const START: u64 = 4;
const INTERRUPT: u64 = 5;
const LIST: u64 = 6;
const HISTORY: u64 = 7;
const MODEL: &str = "gpt-6-sol";
const CLIENT: &str = "ats_workspace";

struct TurnInput {
    parts: Vec<Value>,
    context: Option<Value>,
}

// The initialize response exposes the server version, but no per-field
// capability list. Choose the old inline wire format on unrecognized builds,
// since a server that ignores additionalContext would silently drop the data.
fn supports_turn_context(user_agent: &str) -> bool {
    let Some((_, version)) = user_agent
        .split(" (")
        .next()
        .and_then(|s| s.rsplit_once('/'))
    else {
        return false;
    };
    let mut parts = version.split('.');
    let (Some("0"), Some(minor)) = (parts.next(), parts.next()) else {
        return false;
    };
    minor.parse::<u32>().is_ok_and(|n| n >= 180)
}

#[derive(Default)]
pub struct Session {
    pub page_dir: std::path::PathBuf,
    pub ready: bool,
    pub thread_id: Option<String>,
    turn_id: Option<String>,
    pending_input: Option<TurnInput>,
    reference_context: bool,
    start_without_tools: Option<Value>,
    pub busy: bool,
    pub stopping: bool,
    listing: Option<Vec<Value>>,
    listed_threads: HashSet<String>,
    pub reference_history: crate::reference_history::History,
    reading: Option<String>,
    raw_tools: HashMap<String, (String, Value)>,
}

// The app server normally takes its originator from initialize.clientInfo.
fn app_server_command() -> Command {
    let mut command = Command::new("codex");
    command.env_remove("CODEX_INTERNAL_ORIGINATOR_OVERRIDE");
    command
}

fn workspace_thread(
    thread: &Value,
    output_dir: &std::path::Path,
    store: &crate::store::Store,
) -> Result<bool> {
    if thread["originator"] == CLIENT {
        return Ok(true);
    }
    // Never take a Desktop conversation just because it was run in a known
    // directory, had a similar title, or was supplied in a URL.
    let (Some(id), Some(created), Some(cwd)) = (
        thread["id"].as_str(),
        thread["createdAt"].as_i64(),
        thread["cwd"].as_str(),
    ) else {
        return Ok(false);
    };
    if thread["originator"] != "Codex Desktop"
        || thread["source"] != "vscode"
        || std::path::Path::new(cwd) != output_dir
        || created <= 0
        || id.len() != 36
    {
        return Ok(false);
    }
    store.verified_workspace_origin(id, created)
}

pub async fn spawn(page_dir: &std::path::Path) -> Result<tokio::process::Child> {
    let mut command = app_server_command();
    command
        .args(["app-server", "--listen", "stdio://", "-c"])
        .arg(format!("model={MODEL:?}"))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    for (key, value) in crate::agent_context::environment(page_dir)? {
        command.arg("-c").arg(format!(
            "shell_environment_policy.set.{key}={}",
            json!(value.to_string_lossy())
        ));
    }
    #[cfg(target_os = "macos")]
    configure_macos_proxy(&mut command).await;
    let child = command
        .spawn()
        .context("Could not start local Codex. Run codex --version in the terminal that launched the daemon.")?;
    Ok(child)
}

#[cfg(target_os = "macos")]
pub(crate) async fn configure_macos_proxy(command: &mut Command) {
    fn is_set(name: &str) -> bool {
        std::env::var_os(name).is_some() || std::env::var_os(name.to_ascii_lowercase()).is_some()
    }

    let proxy_variables = [
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "WS_PROXY",
        "WSS_PROXY",
        "ALL_PROXY",
    ];
    if proxy_variables.iter().any(|name| is_set(name)) {
        return;
    }
    let Ok(output) = Command::new("/usr/sbin/scutil")
        .arg("--proxy")
        .output()
        .await
    else {
        return;
    };
    if !output.status.success() {
        return;
    }
    let settings = String::from_utf8_lossy(&output.stdout);
    let value = |key| {
        settings.lines().find_map(|line| {
            let (name, value) = line.split_once(" : ")?;
            (name.trim() == key).then(|| value.trim())
        })
    };
    if value("HTTPSEnable") != Some("1") {
        return;
    }
    let (Some(host), Some(port)) = (value("HTTPSProxy"), value("HTTPSPort")) else {
        return;
    };
    let Ok(port) = port.parse::<u16>() else {
        return;
    };
    if host.is_empty() || port == 0 {
        return;
    }
    let address = if host.parse::<std::net::Ipv6Addr>().is_ok() {
        format!("http://[{host}]:{port}")
    } else {
        format!("http://{host}:{port}")
    };
    // Codex inference can use WebSockets. Give that transport the same
    // enabled proxy as HTTPS without changing any system or CLI settings.
    for name in proxy_variables {
        command.env(name, &address);
    }
    if !is_set("NO_PROXY") {
        command.env("NO_PROXY", "localhost,127.0.0.1,::1");
    }
}

impl Session {
    pub fn new(page_dir: std::path::PathBuf) -> Self {
        Self {
            page_dir,
            ..Default::default()
        }
    }
    pub fn owns_request(&self, params: &Value) -> bool {
        self.busy
            && !self.stopping
            && self.turn_id.is_some()
            && self.thread_id.is_some()
            && self.thread_id.as_deref() == params["threadId"].as_str()
            && self.turn_id.as_deref() == params["turnId"].as_str()
    }
    pub async fn action(
        &mut self,
        socket: &mut WebSocket,
        input: &mut ChildStdin,
        action: Action,
    ) -> Result<()> {
        match action {
            Action::Send {
                thread_id,
                text,
                images,
                text_elements,
                mentions,
                references,
                page_context,
                ..
            } => {
                if self.busy {
                    return emit(
                        socket,
                        json!({"type":"notice","message":"A response is already in progress."}),
                    )
                    .await;
                }
                if !self.ready {
                    return emit(
                        socket,
                        json!({"type":"error","message":"Codex is not ready or the message is empty."}),
                    )
                    .await;
                }
                let content =
                    match crate::chat_input::input(&text, &images, &text_elements, &mentions)
                        .and_then(|parts| {
                            if references.is_some() && !self.reference_context {
                                bail!("Reconnect before sending separated references.");
                            }
                            let context = self
                                .reference_context
                                .then(|| {
                                    crate::chat_input::turn_context(
                                        &text,
                                        &mentions,
                                        references.as_deref(),
                                        page_context.as_ref(),
                                    )
                                })
                                .transpose()?;
                            Ok(TurnInput { parts, context })
                        }) {
                        Ok(content) => content,
                        Err(error) => {
                            return emit(
                                socket,
                                json!({"type":"error","message":error.to_string()}),
                            )
                            .await;
                        }
                    };
                if thread_id
                    .as_ref()
                    .is_some_and(|id| !self.listed_threads.contains(id))
                {
                    return emit(
                        socket,
                        json!({"type":"error","code":"THREAD_UNAVAILABLE","message":"This conversation is unavailable. Your message was not sent."}),
                    )
                    .await;
                }
                self.busy = true;
                if thread_id.is_some() && self.thread_id == thread_id {
                    return self.start_turn(input, content).await;
                }
                self.pending_input = Some(content);
                let instructions = crate::agent_context::CODEX_INSTRUCTIONS;
                let mut settings = json!({"sandbox":"read-only","approvalPolicy":"never","model":MODEL,"developerInstructions":instructions});
                match thread_id {
                    Some(thread_id) => {
                        let mut params = settings;
                        params["threadId"] = json!(thread_id);
                        params["excludeTurns"] = json!(true);
                        rpc(input, THREAD, "thread/resume", params).await
                    }
                    None => {
                        settings["cwd"] = json!(artifacts::output_dir());
                        settings["experimentalRawEvents"] = json!(true);
                        self.start_without_tools = Some(settings.clone());
                        settings["dynamicTools"] = json!([crate::object_view::spec()]);
                        rpc(input, THREAD, "thread/start", settings).await
                    }
                }
            }
            Action::Stop => {
                if !self.busy || self.stopping {
                    return Ok(());
                }
                self.stopping = true;
                self.interrupt(input).await
            }
            Action::List if self.ready && self.listing.is_none() => {
                self.listing = Some(Vec::new());
                list_threads(input, &Value::Null).await
            }
            Action::Read { thread_id } if self.ready && !self.busy && self.reading.is_none() => {
                if !self.listed_threads.contains(&thread_id) {
                    return emit(socket, json!({"type":"historyError","threadId":thread_id,"message":"This ATS conversation could not be found."})).await;
                }
                self.reference_history.begin(&thread_id);
                self.reading = Some(thread_id.clone());
                read_history(input, &thread_id, &Value::Null).await
            }
            _ => Ok(()),
        }
    }

    pub async fn event(
        &mut self,
        socket: &mut WebSocket,
        input: &mut ChildStdin,
        event: Value,
        store: &crate::store::Store,
    ) -> Result<()> {
        if let Some(method) = event["method"].as_str() {
            if !event["id"].is_null() {
                // ATS displays Codex tool results. Browser tool execution has no handler.
                return write(input, json!({"id":event["id"],"error":{"code":-32601,"message":"Browser tool execution is unavailable"}})).await;
            }
            let params = &event["params"];
            if !self.busy || params["threadId"].as_str() != self.thread_id.as_deref() {
                return Ok(());
            }
            match method {
                "turn/started" if self.turn_id.is_none() => {
                    self.turn_id = params["turn"]["id"].as_str().map(str::to_owned);
                    if self.stopping {
                        self.interrupt(input).await?;
                    }
                }
                "item/agentMessage/delta" => {
                    emit(
                        socket,
                        json!({"type":"delta","id":params["itemId"],"text":params["delta"]}),
                    )
                    .await?;
                }
                "item/started" | "item/completed" if params["item"]["type"] != "userMessage" => {
                    if let Some(message) =
                        items::message(&params["item"], method == "item/completed").await
                    {
                        emit(socket, json!({"type":"message","message":message})).await?;
                    }
                }
                "rawResponseItem/completed" => {
                    self.raw_tool_event(socket, &params["item"]).await?;
                }
                "error" if params["willRetry"] == true => {
                    emit(
                        socket,
                        json!({"type":"notice","message":params["error"]["message"]}),
                    )
                    .await?;
                }
                "turn/completed" => {
                    self.reset_turn();
                    emit(socket, json!({"type":"done","status":params["turn"]["status"],"message":params["turn"]["error"]["message"]})).await?;
                }
                _ => {}
            }
            return Ok(());
        }

        let Some(id) = event["id"].as_u64() else {
            return Ok(());
        };
        if let Some(error) = event.get("error") {
            let message = error["message"]
                .as_str()
                .unwrap_or("The Codex request failed.");
            // Only retry explicit parameter rejections, never ambiguous failures.
            if id == THREAD
                && event["error"]["code"] == -32602
                && !self.stopping
                && let Some(settings) = self.start_without_tools.take()
            {
                return rpc(input, THREAD, "thread/start", settings).await;
            }
            if matches!(id, INITIALIZE | ACCOUNT) {
                bail!("{message}")
            }
            if id == INTERRUPT {
                self.stopping = false;
                return emit(socket, json!({"type":"stopFailed","message":message})).await;
            }
            if id == LIST {
                self.listing = None;
                return emit(socket, json!({"type":"listError","message":message})).await;
            }
            if id == HISTORY {
                return emit(
                    socket,
                    json!({"type":"historyError","threadId":self.reading.take(),"message":message}),
                )
                .await;
            }
            self.reset_turn();
            return emit(socket, json!({"type":"error","message":message})).await;
        }

        let result = &event["result"];
        match id {
            INITIALIZE => {
                self.reference_context = result["userAgent"]
                    .as_str()
                    .is_some_and(supports_turn_context);
                write(input, json!({"method":"initialized"})).await?;
                rpc(
                    input,
                    ACCOUNT,
                    "account/read",
                    json!({"refreshToken":false}),
                )
                .await?;
            }
            ACCOUNT => {
                self.ready = !result["account"].is_null() || result["requiresOpenaiAuth"] == false;
                emit(
                    socket,
                    json!({"type":"ready","agent":"codex","authenticated":self.ready,"model":MODEL,"pageBridge":true,"objectView":true,"referenceContext":self.reference_context,"referenceText":self.reference_context,"imageInput":true,"localPaths":cfg!(target_os="macos")}),
                )
                .await?;
            }
            THREAD => {
                self.start_without_tools = None;
                self.thread_id = Some(
                    result["thread"]["id"]
                        .as_str()
                        .context("Codex did not return a thread ID")?
                        .to_owned(),
                );
                if let Some(id) = &self.thread_id {
                    self.listed_threads.insert(id.clone());
                }
                emit(socket, json!({"type":"thread","id":self.thread_id})).await?;
                if self.stopping {
                    self.reset_turn();
                    emit(socket, json!({"type":"done","status":"interrupted"})).await?;
                } else if let Some(content) = self.pending_input.take() {
                    self.start_turn(input, content).await?;
                }
            }
            START if self.busy && self.turn_id.is_none() => {
                self.turn_id = result["turn"]["id"].as_str().map(str::to_owned);
                if self.stopping {
                    self.interrupt(input).await?;
                }
            }
            LIST => {
                if let Some(list) = &mut self.listing {
                    for thread in result["data"].as_array().into_iter().flatten() {
                        if !workspace_thread(thread, &artifacts::output_dir(), store)? {
                            continue;
                        }
                        let Some(id) = thread["id"].as_str() else {
                            continue;
                        };
                        self.listed_threads.insert(id.to_owned());
                        self.reference_history.listed(thread);
                        let title = thread["name"]
                            .as_str()
                            .or_else(|| {
                                thread["preview"]
                                    .as_str()
                                    .filter(|preview| !preview.trim().is_empty())
                            })
                            .unwrap_or("New chat");
                        list.push(json!({"id":id,"title":title}));
                    }
                    if result["nextCursor"].is_string() {
                        return list_threads(input, &result["nextCursor"]).await;
                    }
                    emit(
                        socket,
                        json!({"type":"threads","threads":self.listing.take()}),
                    )
                    .await?;
                }
            }
            HISTORY => {
                if let Some(thread_id) = &self.reading {
                    for entry in result["data"].as_array().into_iter().flatten() {
                        if let Some(mut message) = items::message(&entry["item"], true).await {
                            if self.reference_history.register(entry).is_some() {
                                message["referenceHistory"] = json!(true);
                            }
                            emit(socket, json!({"type":"historyItem","threadId":thread_id,"message":message})).await?;
                        }
                    }
                    if result["nextCursor"].is_string() {
                        return read_history(input, thread_id, &result["nextCursor"]).await;
                    }
                    emit(
                        socket,
                        json!({"type":"historyDone","threadId":self.reading.take()}),
                    )
                    .await?;
                }
            }
            _ => {}
        }
        Ok(())
    }

    async fn start_turn(&self, input: &mut ChildStdin, content: TurnInput) -> Result<()> {
        let mut params = json!({
            "threadId": self.thread_id,
            "model": MODEL,
            "cwd":artifacts::output_dir(),
            "sandboxPolicy":{"type":"workspaceWrite","writableRoots":[artifacts::output_dir(), self.page_dir.clone()],
              "networkAccess":false,"excludeTmpdirEnvVar":true,"excludeSlashTmp":true},
            "input": content.parts
        });
        if let Some(context) = content.context {
            params["additionalContext"] = context;
        }
        rpc(input, START, "turn/start", params).await
    }

    async fn interrupt(&self, input: &mut ChildStdin) -> Result<()> {
        if let Some(turn_id) = &self.turn_id {
            rpc(
                input,
                INTERRUPT,
                "turn/interrupt",
                json!({"threadId":self.thread_id,"turnId":turn_id}),
            )
            .await?;
        }
        Ok(())
    }

    fn reset_turn(&mut self) {
        self.start_without_tools = None;
        self.turn_id = None;
        self.pending_input = None;
        self.busy = false;
        self.stopping = false;
        self.raw_tools.clear();
    }

    async fn raw_tool_event(&mut self, socket: &mut WebSocket, item: &Value) -> Result<()> {
        let Some(id) = item["call_id"].as_str() else {
            return Ok(());
        };
        let (name, args, result) = match item["type"].as_str() {
            Some("custom_tool_call") if item["name"] == "exec" => {
                let name = "Run tool".to_owned();
                let args = json!({"input":items::bounded(&item["input"])});
                self.raw_tools
                    .insert(id.to_owned(), (name.clone(), args.clone()));
                (name, args, None)
            }
            Some("custom_tool_call_output") => {
                let Some((name, args)) = self.raw_tools.remove(id) else {
                    return Ok(());
                };
                (name, args, Some(json!({"output":item["output"]})))
            }
            _ => return Ok(()),
        };
        let message = items::assistant(id, vec![items::tool(id, &name, args, result, false)]);
        emit(socket, json!({"type":"message","message":message})).await
    }
}

async fn list_threads(input: &mut ChildStdin, cursor: &Value) -> Result<()> {
    rpc(
        input,
        LIST,
        "thread/list",
        json!({
            "cwd":runtime::thread_roots(),
        "sourceKinds":["appServer","vscode"],"limit":50,"sortKey":"updated_at","cursor":cursor
        }),
    )
    .await
}

async fn read_history(input: &mut ChildStdin, thread_id: &str, cursor: &Value) -> Result<()> {
    rpc(
        input,
        HISTORY,
        "thread/items/list",
        json!({
            "threadId":thread_id,"limit":25,"cursor":cursor
        }),
    )
    .await
}

async fn rpc(input: &mut ChildStdin, id: u64, method: &str, params: Value) -> Result<()> {
    write(input, json!({"id":id,"method":method,"params":params})).await
}

async fn write(input: &mut ChildStdin, payload: Value) -> Result<()> {
    input.write_all(payload.to_string().as_bytes()).await?;
    input.write_all(b"\n").await?;
    input.flush().await?;
    Ok(())
}

async fn emit(socket: &mut WebSocket, payload: Value) -> Result<()> {
    socket
        .send(Message::Text(payload.to_string().into()))
        .await?;
    Ok(())
}

#[cfg(test)]
mod view_tests {
    use super::*;
    #[test]
    fn a_parent_originator_cannot_replace_the_workspace_client() {
        let cmd = app_server_command();
        assert!(
            cmd.as_std()
                .get_envs()
                .any(|(key, value)| key == "CODEX_INTERNAL_ORIGINATOR_OVERRIDE" && value.is_none())
        );
    }

    #[test]
    fn legacy_desktop_origin_requires_the_private_root_and_a_verified_operation() {
        let dir = std::env::temp_dir().join(crate::broker::random().unwrap());
        let store = crate::store::Store::open(&dir).unwrap();
        let id = "aaaabbbb-2222-4333-8444-555566667777";
        let tab = "00000000-1111-4222-8333-444455556666";
        let created = crate::broker::now() as i64 - 2;
        let thread = json!({"originator":"Codex Desktop","cwd":dir,"source":"vscode","id":id,"createdAt":created});
        assert!(workspace_thread(&json!({"originator":CLIENT}), &dir, &store).unwrap());
        assert!(!workspace_thread(&thread, &dir, &store).unwrap());
        let op = store
            .begin_operation(
                Some(id),
                Some(tab),
                "action.page",
                Some("recruitment/sheets/workbook"),
                None,
            )
            .unwrap();
        assert!(!workspace_thread(&thread, &dir, &store).unwrap());
        store.finish_operation(op, "completed", 20).unwrap();
        assert!(workspace_thread(&thread, &dir, &store).unwrap());
        assert!(!workspace_thread(&thread, &dir.join("other"), &store).unwrap());
        for (key, value) in [
            ("source", json!("cli")),
            ("originator", json!("other")),
            ("id", json!(tab)),
            ("createdAt", json!(created + 3600)),
        ] {
            let mut unrelated = thread.clone();
            unrelated[key] = value;
            assert!(!workspace_thread(&unrelated, &dir, &store).unwrap());
        }
        drop(store);
        rusqlite::Connection::open(dir.join("runtime.sqlite3"))
            .unwrap()
            .execute("DELETE FROM operation_audit", [])
            .unwrap();
        let resumed = crate::store::Store::open(&dir).unwrap();
        assert!(workspace_thread(&thread, &dir, &resumed).unwrap());
        drop(resumed);
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn separate_context_requires_a_supported_server_build() {
        for agent in [
            "Codex Desktop/0.180.0-alpha.5.1 (Mac OS 27.2.1) dumb (ats_workspace; 0.2.28)",
            "codex_cli_rs/0.180.1 (Linux)",
        ] {
            assert!(supports_turn_context(agent));
        }
        for agent in ["", "codex/unknown", "cli/0.179.9 (Linux) app/0.180.0"] {
            assert!(!supports_turn_context(agent));
        }
    }
    #[test]
    fn only_the_active_thread_and_turn_can_read() {
        let mut session = Session {
            thread_id: Some("thread-a".into()),
            turn_id: Some("turn-b".into()),
            busy: true,
            ..Default::default()
        };
        let request = json!({"threadId":"thread-a","turnId":"turn-b"});
        assert!(session.owns_request(&request));
        assert!(!session.owns_request(&json!({"threadId":"another","turnId":"turn-b"})));
        assert!(!session.owns_request(&json!({"threadId":"thread-a","turnId":"previous"})));
        session.stopping = true;
        assert!(!session.owns_request(&request));
        session.stopping = false;
        session.busy = false;
        assert!(!session.owns_request(&request));
        assert!(!Session::default().owns_request(&json!({})));
    }
}
