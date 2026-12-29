//! Provider-neutral browser connection and Skill operation lifecycle.
use crate::channel::SkillChannel;
use anyhow::{Context, Result, bail};
use axum::extract::ws::{Message, WebSocket};
use serde_json::{Value, json};
use std::collections::HashMap;
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin},
};

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Action {
    #[serde(rename = "reference.read")]
    ReferenceRead {
        request_id: String,
        thread_id: String,
        message_id: String,
    },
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
        // ACP providers receive the original text and images. These annotations
        // are only serialized by the Codex App Server input adapter.
        #[serde(default, skip_serializing)]
        text_elements: Vec<crate::chat_input::TextElement>,
        #[serde(default, skip_serializing)]
        mentions: Vec<crate::chat_input::Mention>,
        // Only enabled for native clients advertising referenceContext.
        #[serde(default, skip_serializing)]
        references: Option<Vec<Value>>,
        page_context: Option<Value>,
        user_id: Option<String>,
    },
    Stop,
    Authenticate,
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

enum Events {
    Codex(tokio::io::Lines<BufReader<tokio::process::ChildStdout>>),
    Native(tokio::sync::mpsc::Receiver<Value>),
}
impl Events {
    async fn next(&mut self) -> Result<Option<Value>> {
        match self {
            Self::Native(events) => Ok(events.recv().await),
            Self::Codex(lines) => match lines.next_line().await? {
                Some(line) => Ok(Some(
                    serde_json::from_str(&line).context("Codex returned an invalid message")?,
                )),
                None => Ok(None),
            },
        }
    }
}

enum Driver {
    Codex(Box<crate::codex::Session>),
    Harness {
        client: Option<crate::harness::Client>,
        ready: bool,
        can_send: bool,
        busy: bool,
        stopping: bool,
        thread: Option<String>,
    },
}

impl Driver {
    async fn spawn(
        agent: &str,
        page_dir: &std::path::Path,
    ) -> Result<(Self, Option<Child>, Option<ChildStdin>, Events)> {
        if agent == "codex" {
            let mut child = crate::codex::spawn(page_dir).await?;
            let mut input = child.stdin.take().context("Agent stdin unavailable")?;
            write(&mut input, json!({"id":1,"method":"initialize","params":{
                "clientInfo":{"name":"ats_workspace","title":"ATS Workspace","version":env!("CARGO_PKG_VERSION")},
                "capabilities":{"experimentalApi":true,"requestAttestation":false}
            }})).await?;
            let output =
                BufReader::new(child.stdout.take().context("Agent stdout unavailable")?).lines();
            return Ok((
                Self::Codex(Box::new(crate::codex::Session::new(page_dir.to_owned()))),
                Some(child),
                Some(input),
                Events::Codex(output),
            ));
        }
        let mut client = crate::harness::Client::start(agent, page_dir).await?;
        let (_, empty) = tokio::sync::mpsc::channel(1);
        let events = std::mem::replace(&mut client.events, empty);
        Ok((
            Self::Harness {
                client: Some(client),
                ready: false,
                can_send: false,
                busy: false,
                stopping: false,
                thread: None,
            },
            None,
            None,
            Events::Native(events),
        ))
    }
    async fn close(&mut self) {
        if let Self::Harness { client, .. } = self
            && let Some(client) = client.take()
        {
            client.close().await;
        }
    }
    fn ready(&self) -> bool {
        match self {
            Self::Codex(s) => s.ready,
            Self::Harness { ready, .. } => *ready,
        }
    }
    fn busy(&self) -> bool {
        match self {
            Self::Codex(s) => s.busy,
            Self::Harness { busy, .. } => *busy,
        }
    }
    fn stopping(&self) -> bool {
        match self {
            Self::Codex(s) => s.stopping,
            Self::Harness { stopping, .. } => *stopping,
        }
    }
    fn thread_id(&self) -> Option<String> {
        match self {
            Self::Codex(s) => s.thread_id.clone(),
            Self::Harness { thread, .. } => thread.clone(),
        }
    }
    async fn action(
        &mut self,
        socket: &mut WebSocket,
        input: &mut Option<ChildStdin>,
        action: Action,
    ) -> Result<()> {
        if let Self::Codex(s) = self {
            return s
                .action(
                    socket,
                    input.as_mut().context("Codex stdin unavailable")?,
                    action,
                )
                .await;
        }
        if let Self::Harness {
            ready,
            can_send,
            busy,
            stopping,
            ..
        } = self
        {
            match &action {
                Action::Send {
                    text,
                    images,
                    text_elements,
                    mentions,
                    references,
                    ..
                } => {
                    if !*ready || !*can_send || *busy {
                        return emit(socket,json!({"type":"error","message":"Wait until the Agent is connected and ready."})).await;
                    }
                    if references.is_some() {
                        return emit(socket,json!({"type":"error","message":"This provider requires inline references."})).await;
                    }
                    if let Err(error) =
                        crate::chat_input::input(text, images, text_elements, mentions)
                    {
                        return emit(socket, json!({"type":"error","message":error.to_string()}))
                            .await;
                    }
                    *busy = true;
                }
                Action::Stop if *busy => *stopping = true,
                Action::Authenticate if !*busy => {}
                Action::List => {}
                Action::Read { .. } if !*busy => {}
                _ => return Ok(()),
            }
        }
        if let Self::Harness {
            client: Some(client),
            ..
        } = self
        {
            client
                .commands
                .send(serde_json::to_value(action)?)
                .await
                .context("Native adapter closed")?;
        }
        Ok(())
    }
    async fn event(
        &mut self,
        socket: &mut WebSocket,
        input: &mut Option<ChildStdin>,
        mut event: Value,
        store: &crate::store::Store,
    ) -> Result<()> {
        if let Self::Codex(s) = self {
            return s
                .event(
                    socket,
                    input.as_mut().context("Codex stdin unavailable")?,
                    event,
                    store,
                )
                .await;
        }
        if let Self::Harness {
            ready,
            can_send,
            busy,
            stopping,
            thread,
            ..
        } = self
        {
            match event["type"].as_str() {
                Some("ready") => {
                    *ready = event["authenticated"] == true;
                    *can_send = event["canSend"] != false;
                    event["localPaths"] = json!(cfg!(target_os = "macos"));
                }
                Some("thread") => *thread = event["id"].as_str().map(str::to_owned),
                Some("done" | "error") => {
                    *busy = false;
                    *stopping = false;
                }
                Some("stopFailed") => *stopping = false,
                Some("message" | "historyItem") => {
                    // Reuse the scoped artifact renderer for every provider. Text is
                    // never a reason to read an arbitrary local path.
                    if let Some(content) = event["message"]["content"].as_array_mut() {
                        let mut parts = Vec::new();
                        for part in content.drain(..) {
                            if part["type"] == "text" {
                                parts.extend(
                                    crate::items::text_parts(
                                        part["text"].as_str().unwrap_or_default(),
                                    )
                                    .await,
                                );
                            } else {
                                parts.push(part);
                            }
                        }
                        *content = parts;
                    }
                }
                Some(
                    "delta" | "threads" | "listError" | "historyDone" | "historyError" | "notice"
                    | "authenticating",
                ) => {}
                _ => return Ok(()),
            }
        }
        emit(socket, event).await
    }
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

pub async fn run(
    socket: &mut WebSocket,
    broker: std::sync::Arc<crate::broker::Broker>,
    tab_id: String,
    agent: &str,
) -> Result<()> {
    let mut pages = SkillChannel::new()?;
    let mut context = crate::broker::Context {
        tab: Some(tab_id.clone()),
        ..Default::default()
    };
    let mut browser_replies = HashMap::<String, tokio::sync::oneshot::Sender<Value>>::new();
    let mut views = crate::object_view::Pending::new();
    let mut lookups = tokio::task::JoinSet::new();
    let mut job: Option<tokio::task::JoinHandle<(String, Value)>> = None;
    let mut picker: Option<tokio::task::JoinHandle<(String, Result<Value>)>> = None;
    emit(socket, json!({"type":"agents","agents":[
        {"id":"codex","name":"Codex"},{"id":"myflicker","name":"MyFlicker"},{"id":"workbuddy","name":"WorkBuddy"},{"id":"orca","name":"Orca"}
    ]})).await?;
    let (mut driver, mut child, mut input, mut output) =
        Driver::spawn(agent, pages.directory()).await?;
    let (tab_id, lease, mut browser_commands) = broker.register(tab_id).await?;
    let mut shutdown = broker.shutdown.subscribe();
    let mut page_poll = tokio::time::interval(std::time::Duration::from_millis(60));
    page_poll.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    let outcome = async { loop {
        tokio::select! {
            _ = shutdown.recv() => return Ok(()),
            message = socket.recv() => match message {
                Some(Ok(Message::Text(text))) => match serde_json::from_str::<Action>(&text) {
                    Ok(Action::PageReady) => pages.ready = true,
                    Ok(Action::ReferenceRead {request_id,thread_id,message_id}) if request_id.len()<=64 => {
                        if let Driver::Codex(session)=&driver
                            && session.ready && lookups.len()<2
                            && let Some(lookup)=session.reference_history.lookup(&thread_id,&message_id) {
                            lookups.spawn_blocking(move || (request_id,lookup.read()));
                        } else {
                            emit(socket,json!({"type":"reference.data","requestId":request_id,"snapshot":null})).await?;
                        }
                    }
                    Ok(Action::PickPath { request_id, kind }) => {
                        if !driver.ready() || request_id.len()>64 || picker.is_some() {
                            emit(socket,json!({"type":"local.path","requestId":request_id,"error":"A path picker is already open or the connection is not ready."})).await?;
                        } else { picker=Some(tokio::spawn(async move {(request_id,crate::local_paths::pick(kind).await)})); }
                    },
                    Ok(Action::PageResult { request_id, result }) => { if let Some(reply)=browser_replies.remove(&request_id) { let _=reply.send(result); } },
                    Ok(Action::Stop) => {
                        views.abort_all();
                        if let Some(job)=job.take(){job.abort();}
                        browser_replies.clear();
                        pages.fail("TURN_ENDED", "The turn ended before the page replied.").await?;
                        driver.action(socket, &mut input, Action::Stop).await?;
                    }
                    Ok(action @ Action::Send { .. }) if !driver.busy() => {
                        if let Action::Send { page_context, user_id, .. } = &action {
                            context.user=user_id.clone();
                            let mut snapshot=page_context.clone().unwrap_or_else(||json!({}));
                            snapshot["tab_id"]=json!(tab_id);
                            snapshot["user_id"]=json!(context.user);
                            pages.begin_turn(&snapshot).await?;
                        }
                        driver.action(socket, &mut input, action).await?;
                    }
                    Ok(action) => driver.action(socket, &mut input, action).await?,
                    Err(_) => emit(socket, json!({"type":"notice","message":"Unrecognized chat request."})).await?,
                },
                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => return Ok(()),
                _ => {}
            },
            event = output.next() => {
                let Some(event) = event? else { bail!("The selected Agent connection closed.") };
                if let Driver::Codex(session)=&driver
                    && event["method"]=="item/tool/call" && !event["id"].is_null() {
                    let mut current=context.clone();
                    current.thread=driver.thread_id();
                    if let Some(response)=crate::object_view::start(&mut views,broker.clone(),current,&event,session.owns_request(&event["params"])) {
                        write(input.as_mut().context("Codex stdin unavailable")?,response).await?;
                    }
                    continue;
                }
                driver.event(socket, &mut input, event, &broker.store).await?;
                if !driver.busy() { views.abort_all(); if let Some(job)=job.take(){job.abort();} pages.fail("TURN_ENDED", "The turn ended before the page replied.").await?; }
            }
            Some(Ok((id,snapshot))) = lookups.join_next(), if !lookups.is_empty() => {
                emit(socket,json!({"type":"reference.data","requestId":id,"snapshot":snapshot})).await?;
            }
            Some(view) = views.join_next(), if !views.is_empty() => {
                match view {
                    Ok((id,result)) if driver.busy() && !driver.stopping() =>
                        write(input.as_mut().context("Codex stdin unavailable")?, json!({"id":id,"result":result})).await?,
                    Err(e) if e.is_panic()=>bail!("The object reader exited unexpectedly."),
                    _ => {}
                }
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
            _ = page_poll.tick(), if driver.busy() && !driver.stopping() && job.is_none() => {
                if let Some(request) = pages.poll().await? {
                    let broker=broker.clone(); let mut context=context.clone();
                    context.thread=driver.thread_id();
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
    driver.close().await;
    drop(input);
    if let Some(child) = child.as_mut()
        && tokio::time::timeout(std::time::Duration::from_secs(7), child.wait())
            .await
            .is_err()
    {
        let _ = child.kill().await;
    }
    outcome
}
