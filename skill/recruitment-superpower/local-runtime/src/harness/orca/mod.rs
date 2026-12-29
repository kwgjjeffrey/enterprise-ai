//! Enterprise AI is a client of Orca Server. Orca owns the journal, agent
//! process and conversation lifecycle, including continuation after reconnect.
mod messages;
mod server;
use super::{Client, random_id};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use server::Server;
pub(crate) use server::shutdown;
use std::{
    collections::{HashMap, HashSet},
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::{
    sync::mpsc,
    time::{Instant, sleep},
};

struct Session {
    server: Server,
    folder: PathBuf,
    workspace: String,
    agent: String,
    page_dir: PathBuf,
    events: mpsc::Sender<Value>,
    current: Option<Turn>,
}
struct Turn {
    sid: String,
    request: String,
    fence: u64,
    turn_id: Option<String>,
    revisions: HashMap<String, u64>,
    started: Instant,
    stop: bool,
    _channel: Channel,
}

// Each child shell gets its own ORCA_AGENT_SESSION_ID. The link exists only
// during this turn and doubles as a cross-tab lease on this conversation.
struct Channel(PathBuf);
impl Channel {
    fn bind(folder: &Path, sid: &str, dir: &Path) -> Result<Self> {
        let link = folder.join(format!(".{sid}"));
        if link.is_symlink() && !link.exists() {
            std::fs::remove_file(&link)?;
        }
        std::os::unix::fs::symlink(dir, &link)
            .context("This Orca chat is already in use. Check its history before retrying.")?;
        Ok(Self(link))
    }
}
impl Drop for Channel {
    fn drop(&mut self) {
        let _ = std::fs::remove_file(&self.0);
    }
}

pub(super) async fn start(page_dir: &Path) -> Result<Client> {
    let (commands, mut actions) = mpsc::channel::<Value>(32);
    let (tx, events) = mpsc::channel(128);
    let page_dir = page_dir.to_owned();
    let task = tokio::spawn(async move {
        let mut session = match Session::connect(page_dir, tx.clone()).await {
            Ok(session) => session,
            Err(e) => {
                let _=tx.send(json!({"type":"error","code":"AGENT_UNAVAILABLE","message":format!("{e:#}")})).await;
                return;
            }
        };
        loop {
            tokio::select! {
                action=actions.recv()=>{
                    let Some(action)=action else{break};
                    let kind=action["type"].as_str().unwrap_or("");
                    let result=match kind {
                        "list"=>session.list().await,
                        "read"=>session.history(action["threadId"].as_str().unwrap_or("")).await,
                        "send"=>session.send(&action).await,
                        "stop"=>session.stop().await,
                        _=>continue
                    };
                    if let Err(error)=result{
                        let event=match kind{"read"=>"historyError","list"=>"listError","stop"=>"stopFailed",_=>"error"};
                        session.emit(json!({"type":event,"threadId":action["threadId"],"message":error.to_string()})).await;
                    }
                }
                _=sleep(Duration::from_millis(350)),if session.current.is_some()=>{
                    if let Err(error)=session.poll().await {
                        session.current=None;
                        session.emit(json!({"type":"done","status":"failed","message":error.to_string()})).await;
                    }
                }
            }
        }
    });
    Ok(Client {
        commands,
        events,
        task: Some(task),
    })
}

fn choose_agent(installed: &Value, requested: Option<&str>) -> Result<String> {
    let settings = &installed["settings"];
    let enabled = |name: &str| {
        matches!(name, "codex" | "claude")
            && installed["agents"]
                .as_array()
                .is_some_and(|v| v.iter().any(|a| a == name))
            && !settings["disabledTuiAgents"]
                .as_array()
                .is_some_and(|v| v.iter().any(|a| a == name))
    };
    if let Some(name) = requested {
        ensure!(
            enabled(name),
            "The configured Orca agent is unavailable. Check ATS_ORCA_AGENT."
        );
        return Ok(name.into());
    }
    [
        settings["defaultTuiAgent"].as_str().unwrap_or(""),
        "codex",
        "claude",
    ]
    .into_iter()
    .find(|a| enabled(a))
    .map(str::to_owned)
    .context("Install and sign in to Codex or Claude Code for Orca, then reconnect.")
}

fn scoped_tabs(mut snapshot: Value, workspace: &str) -> Result<Vec<Value>> {
    ensure!(
        snapshot["worktree"] == workspace,
        "Orca returned another workspace"
    );
    let rows = snapshot["tabs"]
        .as_array_mut()
        .context("Invalid Orca chat list")?;
    rows.retain(|row| {
        row["type"] == "agent-session"
            && row["sessionId"]
                .as_str()
                .and_then(|sid| sid.strip_prefix("ats_"))
                .is_some_and(|suffix| {
                    suffix.len() == 32 && suffix.bytes().all(|b| b.is_ascii_hexdigit())
                })
    });
    rows.reverse();
    rows.sort_by_key(|row| {
        std::cmp::Reverse(row["chatStatus"]["updatedAt"].as_u64().unwrap_or_default())
    });
    Ok(std::mem::take(rows))
}

impl Session {
    async fn connect(page_dir: PathBuf, events: mpsc::Sender<Value>) -> Result<Self> {
        let server = Server::connect().await?;
        let installed = server.call("preflight.installedAgents", json!({})).await?;
        let agent = choose_agent(&installed, std::env::var("ATS_ORCA_AGENT").ok().as_deref())?;
        let agents = server.call("agentSession.agents", json!({})).await?;
        let capabilities = &agents["agents"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|a| a["agent"] == agent)
            .context("The selected agent does not support Orca chat")?["capabilities"];
        let folder = crate::artifacts::output_dir().join("orca");
        tokio::fs::create_dir_all(&folder).await?;
        ensure!(!folder.is_symlink(), "Invalid Orca workspace");
        let folder = folder.canonicalize()?;
        for name in ["AGENTS.md", "CLAUDE.md"] {
            use std::io::Write;
            let file = std::fs::OpenOptions::new()
                .create_new(true)
                .write(true)
                .open(folder.join(name));
            match file {
                Ok(mut f) => writeln!(
                    f,
                    "{}\nFor Enterprise AI page operations in each shell command first run export ATS_PAGE_BRIDGE=\"$PWD/.$ORCA_AGENT_SESSION_ID\". Only use this session's channel. Never enumerate other sessions.",
                    crate::agent_context::CODEX_INSTRUCTIONS
                )?,
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
                Err(e) => return Err(e.into()),
            }
        }
        let selector =
            json!({"worktree":format!("path:{}",folder.display()),"matchFolderWorkspaces":true});
        let mut shown = server.call("worktree.show", selector.clone()).await?;
        if shown.is_null() {
            server
                .call("repo.add", json!({"path":folder,"kind":"folder"}))
                .await?;
            shown = server.call("worktree.show", selector).await?;
        }
        let w = &shown["worktree"];
        ensure!(
            w["hostId"] == "local" && w["path"] == json!(folder),
            "Orca returned another workspace"
        );
        let workspace = w["id"]
            .as_str()
            .context("Missing Orca workspace")?
            .to_owned();
        let session = Self {
            server,
            folder,
            workspace,
            agent,
            page_dir,
            events,
            current: None,
        };
        session.emit(json!({"type":"ready","agent":"orca","provider":session.agent,"authenticated":true,"canSend":true,
            "imageInput":capabilities["imagePrompts"]==true,"pageBridge":true})).await;
        Ok(session)
    }

    async fn emit(&self, event: Value) {
        let _ = self.events.send(event).await;
    }

    async fn rows(&self) -> Result<Vec<Value>> {
        // agent.list is a process inventory. After a server restart, only
        // the native tab inventory also contains dormant conversations.
        let snapshot = self
            .server
            .call(
                "session.tabs.list",
                json!({"worktree":format!("path:{}",self.folder.display())}),
            )
            .await?;
        scoped_tabs(snapshot, &self.workspace)
    }

    async fn list(&self) -> Result<()> {
        let threads: Vec<Value> = self
            .rows()
            .await?
            .iter()
            .map(|r| json!({"id":r["sessionId"],"title":r["title"].as_str().unwrap_or("New chat")}))
            .collect();
        self.emit(json!({"type":"threads","threads":threads})).await;
        Ok(())
    }
    async fn check(&self, sid: &str) -> Result<()> {
        ensure!(
            self.rows().await?.iter().any(|r| r["sessionId"] == sid),
            "This ATS conversation could not be found."
        );
        Ok(())
    }
    async fn page(&self, sid: &str, cursor: Option<Value>) -> Result<Value> {
        let mut query = json!({"sessionId":sid,"direction":"tail","limit":64});
        if let Some(cursor) = cursor {
            query["direction"] = json!("before");
            query["cursor"] = cursor;
        }
        let mut result = self.server.call("agentSession.history", query).await?;
        let page = result["page"].take();
        ensure!(
            page["sessionId"] == sid && page["items"].is_array(),
            "Invalid Orca history"
        );
        Ok(page)
    }
    async fn history(&self, sid: &str) -> Result<()> {
        self.check(sid).await?;
        let mut page = self.page(sid, None).await?;
        let mut pages = Vec::new();
        let mut cursors = HashSet::new();
        loop {
            pages.push(page["items"].take());
            if page["hasOlder"] != true {
                break;
            }
            let cursor = page["window"]["oldest"].take();
            ensure!(
                !cursor.is_null() && cursors.insert(cursor.to_string()),
                "Invalid Orca history cursor"
            );
            page = self.page(sid, Some(cursor)).await?;
        }
        for items in pages.into_iter().rev() {
            for item in items.as_array().into_iter().flatten() {
                if self.events.is_closed() {
                    return Ok(());
                }
                if let Some(message) = self.server.message(item, true).await {
                    self.emit(json!({"type":"historyItem","threadId":sid,"message":message}))
                        .await;
                }
            }
        }
        self.emit(json!({"type":"historyDone","threadId":sid}))
            .await;
        Ok(())
    }

    async fn send(&mut self, action: &Value) -> Result<()> {
        ensure!(self.current.is_none(), "Wait for the Orca turn to finish");
        let existing = action["threadId"].as_str();
        let sid = if let Some(id) = existing {
            self.check(id).await?;
            id.to_owned()
        } else {
            format!("ats_{}", random_id())
        };
        let channel = Channel::bind(&self.folder, &sid, &self.page_dir)?;
        let state = if existing.is_some() {
            self.page(&sid, None).await?
        } else {
            let fields = json!({"agent":self.agent,"worktree":format!("path:{}",self.folder.display()),"options":{"permissionMode":"ask"}});
            let result = self
                .server
                .mutate("agentSession.create", &sid, None, fields)
                .await?;
            ensure!(
                result["value"]["sessionId"] == sid,
                "Orca returned another conversation"
            );
            result
        };
        ensure!(
            state["working"] != true
                && !state["submissions"]
                    .as_array()
                    .is_some_and(|rows| rows.iter().any(|r| r["dispatchState"] == "pending")),
            "Orca is still working on this conversation. Check its history before retrying."
        );
        let fence = state["fence"]
            .as_u64()
            .context("Missing Orca session fence")?;
        let mut blocks = Vec::new();
        if let Some(text) = action["text"].as_str().filter(|s| !s.is_empty()) {
            blocks.push(json!({"type":"text","text":text}));
        }
        for image in action["images"].as_array().into_iter().flatten() {
            blocks.push(self.server.upload(&sid, image).await?);
        }
        let fields = json!({"body":{"kind":"message","role":"user","blocks":blocks}});
        let result = self
            .server
            .mutate("agentSession.send", &sid, Some(fence), fields)
            .await?;
        let request = result["value"]["clientMessageId"]
            .as_str()
            .context("Missing Orca message ID")?
            .to_owned();
        self.emit(json!({"type":"thread","id":sid})).await;
        self.current = Some(Turn {
            sid,
            request,
            fence,
            turn_id: None,
            revisions: HashMap::new(),
            started: Instant::now(),
            stop: false,
            _channel: channel,
        });
        Ok(())
    }
    async fn stop(&mut self) -> Result<()> {
        if let Some(turn) = self.current.as_mut() {
            if let Some(id) = &turn.turn_id {
                self.server
                    .mutate(
                        "agentSession.cancel",
                        &turn.sid,
                        Some(turn.fence),
                        json!({"turnId":id}),
                    )
                    .await?;
            } else {
                // A pending submission has no turn ID yet. Never cancel a previous turn.
                turn.stop = true;
            }
        }
        Ok(())
    }
    async fn poll(&mut self) -> Result<()> {
        let Some(mut turn) = self.current.take() else {
            return Ok(());
        };
        let page = self.page(&turn.sid, None).await?;
        let latest = &page["latestTurn"];
        let body = &latest["turn"];
        ensure!(
            turn.started.elapsed() < Duration::from_secs(1800),
            "Orca is still running. Check history before retrying."
        );
        if body["userItemId"] != format!("orca:{}", turn.request) {
            let rejected = page["submissions"]
                .as_array()
                .into_iter()
                .flatten()
                .any(|s| {
                    s["clientMessageId"] == turn.request
                        && matches!(
                            s["dispatchState"].as_str(),
                            Some("failed" | "rejected" | "unknown")
                        )
                });
            ensure!(
                !rejected && turn.started.elapsed() < Duration::from_secs(90),
                "Orca could not confirm delivery. Check history before retrying."
            );
            self.current = Some(turn);
            return Ok(());
        }
        let id = body["turnId"].as_str().context("Missing Orca turn ID")?;
        // Waking a dormant provider and cancelling a turn both advance the
        // session fence. Adopt it only for the matching user operation in
        // this runtime. A stop also targets the exact turn ID.
        turn.fence = page["fence"]
            .as_u64()
            .context("Missing Orca session fence")?;
        turn.turn_id = Some(id.to_owned());
        // The journal revises streaming items in place. Match by the originating
        // user operation and turn scope, then replace on a newer revision.
        for item in page["items"].as_array().into_iter().flatten() {
            if !turn.changed(item, &latest["itemId"]) {
                continue;
            }
            if let Some(message) = self.server.message(item, false).await {
                self.emit(json!({"type":"message","message":message})).await;
            }
        }
        if let Some(status) = outcome(body) {
            self.emit(json!({"type":"done","status":status})).await;
            return Ok(());
        }
        let prompt = page["actionablePromptIds"]
            .as_array()
            .is_some_and(|v| !v.is_empty());
        if turn.stop || prompt {
            turn.stop = false;
            self.server
                .mutate(
                    "agentSession.cancel",
                    &turn.sid,
                    Some(turn.fence),
                    json!({"turnId":id}),
                )
                .await?;
            ensure!(
                !prompt,
                "Orca requested interactive approval. This turn was stopped without granting permission."
            );
        }
        self.current = Some(turn);
        Ok(())
    }
}

impl Turn {
    fn changed(&mut self, item: &Value, turn: &Value) -> bool {
        if turn.is_null() || item["turnScope"]["turnItemId"] != *turn {
            return false;
        }
        let Some(id) = item["itemId"].as_str() else {
            return false;
        };
        let rev = item["revision"].as_u64().unwrap_or_default();
        self.revisions.insert(id.into(), rev) != Some(rev)
    }
}
fn outcome(turn: &Value) -> Option<&'static str> {
    match turn["state"].as_str()? {
        "completed" => Some(match turn["outcome"].as_str() {
            Some("success") => "completed",
            Some("cancelled" | "canceled" | "interrupted" | "stopped" | "cancellation") => {
                "interrupted"
            }
            _ => "failed",
        }),
        "failed" | "error" => Some("failed"),
        "cancelled" | "interrupted" => Some("interrupted"),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn excludes_other_workspaces_terminals_and_unmarked_sessions() {
        let id = format!("ats_{}", random_id());
        let snapshot = json!({"worktree":"mine","tabs":[
            {"sessionId":id,"type":"agent-session"},
            {"sessionId":random_id(),"type":"agent-session"},
            {"sessionId":"ats_../../outside","type":"agent-session"},
            {"sessionId":id,"type":"terminal"}
        ]});
        assert!(scoped_tabs(snapshot.clone(), "other").is_err());
        let sessions = scoped_tabs(snapshot, "mine").unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["sessionId"], id);
    }

    #[test]
    fn honors_enabled_local_providers() {
        let mut installed =
            json!({"agents":["claude","codex"],"settings":{"defaultTuiAgent":"claude"}});
        assert_eq!(choose_agent(&installed, None).unwrap(), "claude");
        installed["settings"]["disabledTuiAgents"] = json!(["claude"]);
        assert_eq!(choose_agent(&installed, None).unwrap(), "codex");
        assert!(choose_agent(&installed, Some("claude")).is_err());
    }
    #[test]
    fn acknowledgements_never_complete_a_turn() {
        assert_eq!(
            outcome(&json!({"state":"interrupted","outcome":"cancellation"})),
            Some("interrupted")
        );
        assert!(outcome(&json!({"state":"running"})).is_none());
        assert_eq!(
            outcome(&json!({"state":"completed","outcome":"success"})),
            Some("completed")
        );
        assert_eq!(
            outcome(&json!({"state":"completed","outcome":"cancelled"})),
            Some("interrupted")
        );
        assert_eq!(
            outcome(&json!({"state":"completed","outcome":"error"})),
            Some("failed")
        );
    }
}
