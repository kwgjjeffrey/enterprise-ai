use crate::{artifacts, channel::SkillChannel, items, runtime};
use anyhow::{Context, Result, bail};
use axum::extract::ws::{Message, WebSocket};
use serde::Deserialize;
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::process::Stdio;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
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

#[derive(Deserialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
enum Action {
    #[serde(rename = "local.pickPath")]
    PickPath {
        request_id: String,
        kind: crate::local_paths::PathKind,
    },
    Send {
        thread_id: Option<String>,
        text: String,
        #[serde(default)]
        images: Vec<crate::chat_input::Image>,
        page_context: Option<Value>,
        user_id: Option<String>,
    },
    Stop,
    List,
    Read {
        thread_id: String,
    },
    #[serde(rename = "page.ready")]
    PageReady,
    #[serde(rename = "page.result")]
    PageResult {
        request_id: String,
        result: Value,
    },
}

#[derive(Default)]
struct Session {
    page_dir: std::path::PathBuf,
    ready: bool,
    thread_id: Option<String>,
    turn_id: Option<String>,
    pending_input: Option<Vec<Value>>,
    busy: bool,
    stopping: bool,
    listing: Option<Vec<Value>>,
    listed_threads: HashSet<String>,
    reading: Option<String>,
    raw_tools: HashMap<String, (String, Value)>,
}

pub async fn run(
    socket: &mut WebSocket,
    broker: std::sync::Arc<crate::broker::Broker>,
    tab_id: String,
) -> Result<()> {
    let mut pages = SkillChannel::new()?;
    let mut context = crate::broker::Context {
        tab: Some(tab_id.clone()),
        ..Default::default()
    };
    let mut browser_replies = HashMap::<String, tokio::sync::oneshot::Sender<Value>>::new();
    let mut job: Option<tokio::task::JoinHandle<(String, Value)>> = None;
    let mut picker: Option<tokio::task::JoinHandle<(String, Result<Value>)>> = None;
    let python = std::env::var("RECRUITMENT_PYTHON").context(
        "Start the installed runtime through setup.sh so its Python interpreter is configured",
    )?;
    let mut command = Command::new("codex");
    command
        .args(["app-server", "--listen", "stdio://", "-c"])
        .arg(format!("model={MODEL:?}"))
        .arg("-c")
        .arg(format!(
            "shell_environment_policy.set.ATS_PAGE_BRIDGE={}",
            json!(pages.directory())
        ))
        .arg("-c")
        .arg(format!(
            "shell_environment_policy.set.RECRUITMENT_SKILL_DIR={}",
            json!(runtime::skill_dir())
        ))
        .arg("-c")
        .arg(format!(
            "shell_environment_policy.set.RECRUITMENT_PYTHON={}",
            json!(python)
        ))
        .arg("-c")
        .arg(format!(
            "shell_environment_policy.set.RECRUITMENT_HOME={}",
            json!(runtime::home())
        ))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(target_os = "macos")]
    configure_macos_proxy(&mut command).await;
    let mut child = command
        .spawn()
        .context("Could not start local Codex. Run codex --version in the terminal that launched the daemon.")?;
    let mut input = child.stdin.take().context("Codex stdin unavailable")?;
    let mut output =
        BufReader::new(child.stdout.take().context("Codex stdout unavailable")?).lines();
    rpc(
        &mut input,
        INITIALIZE,
        "initialize",
        json!({
            "clientInfo":{"name":CLIENT,"title":"ATS Workspace","version":"0.1.0"},
            "capabilities":{"experimentalApi":true,"requestAttestation":false}
        }),
    )
    .await?;

    let (tab_id, lease, mut browser_commands) = broker.register(tab_id).await?;
    let mut shutdown = broker.shutdown.subscribe();
    let mut session = Session {
        page_dir: pages.directory().to_owned(),
        ..Session::default()
    };
    let mut page_poll = tokio::time::interval(std::time::Duration::from_millis(60));
    page_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let outcome = async { loop {
        tokio::select! {
            _ = shutdown.recv() => return Ok(()),
            message = socket.recv() => match message {
                Some(Ok(Message::Text(text))) => match serde_json::from_str::<Action>(&text) {
                    Ok(Action::PageReady) => pages.ready = true,
                    Ok(Action::PickPath { request_id, kind }) => {
                        if !session.ready || request_id.len()>64 || picker.is_some() {
                            emit(socket,json!({"type":"local.path","requestId":request_id,"error":"A path picker is already open or the connection is not ready."})).await?;
                        } else { picker=Some(tokio::spawn(async move {(request_id,crate::local_paths::pick(kind).await)})); }
                    },
                    Ok(Action::PageResult { request_id, result }) => { if let Some(reply)=browser_replies.remove(&request_id) { let _=reply.send(result); } },
                    Ok(Action::Stop) => {
                        if let Some(job)=job.take(){job.abort();}
                        browser_replies.clear();
                        pages.fail("TURN_ENDED", "The turn ended before the page replied.").await?;
                        session.action(socket, &mut input, Action::Stop).await?;
                    }
                    Ok(action @ Action::Send { .. }) if !session.busy => {
                        if let Action::Send { page_context, user_id, .. } = &action {
                            context.user=user_id.clone();
                            let mut snapshot=page_context.clone().unwrap_or_else(||json!({}));
                            snapshot["tab_id"]=json!(tab_id);
                            snapshot["user_id"]=json!(context.user);
                            pages.begin_turn(&snapshot).await?;
                        }
                        session.action(socket, &mut input, action).await?;
                    }
                    Ok(action) => session.action(socket, &mut input, action).await?,
                    Err(_) => emit(socket, json!({"type":"notice","message":"Unrecognized chat request."})).await?,
                },
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return Ok(()),
                _ => {}
            },
            line = output.next_line() => {
                let Some(line) = line? else { bail!("The local Codex process exited.") };
                let event = serde_json::from_str::<Value>(&line).context("Codex returned an invalid message")?;
                session.codex_event(socket, &mut input, event).await?;
                if !session.busy { if let Some(job)=job.take(){job.abort();} pages.fail("TURN_ENDED", "The turn ended before the page replied.").await?; }
            }
            result = async { picker.as_mut().expect("picker").await }, if picker.is_some() => {
                picker=None;
                match result {
                    Ok((id,Ok(value))) => emit(socket,json!({"type":"local.path","requestId":id,"path":value["path"]})).await?,
                    Ok((id,Err(error))) => emit(socket,json!({"type":"local.path","requestId":id,"error":error.to_string()})).await?,
                    Err(_) => emit(socket,json!({"type":"notice","message":"Local path selection was interrupted."})).await?,
                }
            }
            Some(command) = browser_commands.recv() => {
                browser_replies.retain(|_, reply| !reply.is_closed());
                browser_replies.insert(command.request_id.clone(), command.reply);
                emit(socket,json!({"type":"page.invoke","requestId":command.request_id,"request":command.request})).await?;
            }
            result = async { job.as_mut().expect("job").await }, if job.is_some() => {
                job = None;
                match result { Ok((id,result)) => pages.complete(&id,result).await?, Err(_) => pages.fail("OPERATION_FAILED","The Skill operation was interrupted.").await? }
            }
            _ = page_poll.tick(), if session.busy && !session.stopping && job.is_none() => {
                if let Some(request) = pages.poll().await? {
                    let broker=broker.clone(); let mut context=context.clone();
                    context.thread=session.thread_id.clone();
                    job=Some(tokio::spawn(async move {
                        let result=broker.execute(request["action"].clone(),context).await;
                        (request["id"].as_str().unwrap_or("").to_owned(),result)
                    }));
                }
            }
        }
    }}.await;
    if let Some(job) = job {
        job.abort();
    }
    if let Some(picker) = picker {
        picker.abort();
    }
    broker.unregister(&tab_id, &lease).await;
    outcome
}

#[cfg(target_os = "macos")]
async fn configure_macos_proxy(command: &mut Command) {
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
    async fn action(
        &mut self,
        socket: &mut WebSocket,
        input: &mut ChildStdin,
        action: Action,
    ) -> Result<()> {
        match action {
            Action::Send {
                thread_id, text, images, ..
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
                let content = match crate::chat_input::input(&text, &images) {
                    Ok(content) => content,
                    Err(error) => return emit(socket,json!({"type":"error","message":error.to_string()})).await,
                };
                if thread_id
                    .as_ref()
                    .is_some_and(|id| !self.listed_threads.contains(id))
                {
                    return emit(
                        socket,
                        json!({"type":"error","message":"This ATS conversation could not be found."}),
                    )
                    .await;
                }
                self.busy = true;
                if thread_id.is_some() && self.thread_id == thread_id {
                    return self.start_turn(input, content).await;
                }
                self.pending_input = Some(content);
                let skill_path = runtime::skill_dir();
                let skill = tokio::fs::read_to_string(skill_path.join("SKILL.md"))
                    .await
                    .context("The installed Recruitment Superpower Skill is unavailable")?;
                let instructions = format!(
                    "Registered Recruitment Superpower Skill entry: {}\nBundled CLI interpreter: {}.\nUse RECRUITMENT_SKILL_DIR for reading Skill modules and running its Python scripts. It points to the registered Skill entry. Never resolve that link or copy version-store paths from earlier history into commands. The root Skill instructions are already loaded below.\n\n{skill}",
                    skill_path.display(),
                    std::env::var("RECRUITMENT_PYTHON")?
                );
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
                self.reading = Some(thread_id.clone());
                read_history(input, &thread_id, &Value::Null).await
            }
            _ => Ok(()),
        }
    }

    async fn codex_event(
        &mut self,
        socket: &mut WebSocket,
        input: &mut ChildStdin,
        event: Value,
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
                    json!({"type":"ready","authenticated":self.ready,"model":MODEL,"pageBridge":true,"imageInput":true,"localPaths":cfg!(target_os="macos")}),
                )
                .await?;
            }
            THREAD => {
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
                        if thread["originator"] != CLIENT {
                            continue;
                        }
                        let Some(id) = thread["id"].as_str() else {
                            continue;
                        };
                        self.listed_threads.insert(id.to_owned());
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
                        if let Some(message) = items::message(&entry["item"], true).await {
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

    async fn start_turn(&self, input: &mut ChildStdin, content: Vec<Value>) -> Result<()> {
        rpc(
            input,
            START,
            "turn/start",
            json!({
                "threadId": self.thread_id,
                "model": MODEL,
                "cwd":artifacts::output_dir(),
                "sandboxPolicy":{"type":"workspaceWrite","writableRoots":[artifacts::output_dir(), self.page_dir.clone()],
                  "networkAccess":false,"excludeTmpdirEnvVar":true,"excludeSlashTmp":true},
                "input": content
            }),
        )
        .await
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
                let output = if let Some(parts) = item["output"].as_array() {
                    parts
                        .iter()
                        .filter_map(|part| part["text"].as_str())
                        .filter(|text| !text.contains("data:image/"))
                        .collect::<Vec<_>>()
                        .join("\n")
                } else {
                    items::bounded(&item["output"])
                };
                (
                    name,
                    args,
                    Some(json!({"output":output.chars().take(12_000).collect::<String>()})),
                )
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
