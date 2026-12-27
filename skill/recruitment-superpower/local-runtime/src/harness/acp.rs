//! Native ACP transports. All protocol state stays inside the ATS daemon.
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    sync::{
        Arc,
        atomic::{AtomicBool, AtomicU64, Ordering},
    },
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    process::{Child, ChildStdin, Command},
    sync::{Mutex, mpsc, oneshot},
};

const MAX_FRAME: usize = 40 * 1024 * 1024;
type Pending = HashMap<u64, oneshot::Sender<Value>>;

pub struct Rpc {
    serial: AtomicU64,
    pending: Mutex<Pending>,
    transport: Transport,
    pub alive: AtomicBool,
    notifications: mpsc::Sender<Value>,
    reader: Mutex<Option<tokio::task::JoinHandle<()>>>,
}
enum Transport {
    Stdio {
        input: Mutex<ChildStdin>,
        child: Mutex<Child>,
    },
    Http {
        api: Http,
    },
}
#[derive(Clone)]
pub struct Http {
    pub client: reqwest::Client,
    pub base: String,
    pub password: String,
    pub connection: Option<(String, String)>,
}
impl Http {
    pub async fn request(
        &self,
        path: &str,
        method: reqwest::Method,
        body: Option<&Value>,
    ) -> Result<reqwest::Response> {
        let mut request = self
            .client
            .request(method, format!("{}{path}", self.base))
            .bearer_auth(&self.password)
            .header("X-CodeBuddy-Request", "1")
            .header(
                "Accept",
                if path == "/api/v1/acp" {
                    "application/json, text/event-stream"
                } else {
                    "application/json"
                },
            );
        if path == "/api/v1/acp"
            && let Some((id, token)) = &self.connection
        {
            request = request
                .header("acp-connection-id", id)
                .header("acp-session-token", token);
        }
        if let Some(body) = body {
            request = request.json(body);
        }
        // Raw reqwest errors may contain private URLs. Do not relay them.
        let response = request
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("Local WorkBuddy transport failed"))?;
        anyhow::ensure!(
            response.status().is_success(),
            "Local WorkBuddy request was rejected"
        );
        Ok(response)
    }
    pub async fn json(
        &self,
        path: &str,
        method: reqwest::Method,
        body: Option<&Value>,
    ) -> Result<Value> {
        let response =
            tokio::time::timeout(Duration::from_secs(30), self.request(path, method, body))
                .await??;
        let bytes = tokio::time::timeout(Duration::from_secs(30), response.bytes())
            .await?
            .map_err(|_| anyhow::anyhow!("Local WorkBuddy response failed"))?;
        anyhow::ensure!(bytes.len() <= MAX_FRAME, "Local response is too large");
        serde_json::from_slice(&bytes).context("Invalid local WorkBuddy response")
    }
}
impl Rpc {
    pub async fn stdio(
        mut command: Command,
        notifications: mpsc::Sender<Value>,
    ) -> Result<Arc<Self>> {
        let mut child = command
            .stdin(std::process::Stdio::piped())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped())
            .kill_on_drop(true)
            .process_group(0)
            .spawn()
            .context("Could not start the installed Agent terminal")?;
        let input = child.stdin.take().context("Agent stdin unavailable")?;
        let output = child.stdout.take().context("Agent stdout unavailable")?;
        if let Some(mut errors) = child.stderr.take() {
            tokio::spawn(async move {
                let mut bytes = [0; 8192];
                while matches!(errors.read(&mut bytes).await, Ok(n) if n>0) {}
            });
        }
        let rpc = Arc::new(Self {
            serial: AtomicU64::new(0),
            pending: Mutex::new(HashMap::new()),
            transport: Transport::Stdio {
                input: Mutex::new(input),
                child: Mutex::new(child),
            },
            alive: AtomicBool::new(true),
            notifications,
            reader: Mutex::new(None),
        });
        let owner = rpc.clone();
        let task = tokio::spawn(async move {
            let mut reader = BufReader::new(output);
            let mut bytes = Vec::new();
            loop {
                bytes.clear();
                let result = (&mut reader)
                    .take((MAX_FRAME + 1) as u64)
                    .read_until(b'\n', &mut bytes)
                    .await;
                if !matches!(result, Ok(n) if n>0) || bytes.len() > MAX_FRAME {
                    break;
                }
                if let Ok(event) = serde_json::from_slice(&bytes) {
                    owner.dispatch(event).await;
                }
            }
            owner.disconnected().await;
        });
        *rpc.reader.lock().await = Some(task);
        Ok(rpc)
    }
    pub async fn http(api: Http, notifications: mpsc::Sender<Value>) -> Result<Arc<Self>> {
        // Only header establishment has a deadline. An idle SSE stream is valid.
        let mut response = tokio::time::timeout(
            Duration::from_secs(35),
            api.request("/api/v1/acp", reqwest::Method::GET, None),
        )
        .await??;
        anyhow::ensure!(
            response
                .headers()
                .get("content-type")
                .and_then(|h| h.to_str().ok())
                .unwrap_or("")
                .contains("text/event-stream"),
            "WorkBuddy did not return an ACP event stream"
        );
        let rpc = Arc::new(Self {
            serial: AtomicU64::new(0),
            pending: Mutex::new(HashMap::new()),
            transport: Transport::Http { api },
            alive: AtomicBool::new(true),
            notifications,
            reader: Mutex::new(None),
        });
        let owner = rpc.clone();
        let task = tokio::spawn(async move {
            let mut buffer = Vec::new();
            while let Ok(Some(bytes)) = response.chunk().await {
                buffer.extend_from_slice(&bytes);
                if buffer.len() > MAX_FRAME {
                    break;
                }
                while let Some(pos) = buffer.iter().position(|&c| c == b'\n') {
                    let line: Vec<_> = buffer.drain(..=pos).collect();
                    // Native ACP emits one JSON data line per SSE message.
                    if let Some(raw) = line.strip_prefix(b"data:")
                        && let Ok(event) = serde_json::from_slice(raw)
                    {
                        owner.dispatch(event).await;
                    }
                }
            }
            owner.disconnected().await;
        });
        *rpc.reader.lock().await = Some(task);
        Ok(rpc)
    }
    async fn disconnected(&self) {
        self.alive.store(false, Ordering::SeqCst);
        self.pending.lock().await.clear();
        let _ = self.notifications.send(json!({"disconnected":true})).await;
    }
    async fn dispatch(&self, event: Value) {
        // Responses and replay chunks share one queue. Never acknowledge load
        // before all preceding history updates have reached the browser.
        let _ = self.notifications.send(event).await;
    }
    pub async fn resolve(&self, event: Value) {
        if let Some(id) = event["id"].as_u64()
            && let Some(reply) = self.pending.lock().await.remove(&id)
        {
            let _ = reply.send(event);
        }
    }
    pub async fn write(&self, payload: Value) -> Result<()> {
        anyhow::ensure!(
            self.alive.load(Ordering::SeqCst),
            "Agent disconnected. Reconnect and read the conversation before sending again."
        );
        match &self.transport {
            Transport::Stdio { input, .. } => {
                let mut input = input.lock().await;
                input.write_all(format!("{payload}\n").as_bytes()).await?;
                input.flush().await?;
            }
            Transport::Http { api } => {
                let response = tokio::time::timeout(
                    Duration::from_secs(30),
                    api.request("/api/v1/acp", reqwest::Method::POST, Some(&payload)),
                )
                .await??;
                let is_sse = response
                    .headers()
                    .get("content-type")
                    .and_then(|h| h.to_str().ok())
                    .unwrap_or("")
                    .contains("text/event-stream");
                if is_sse {
                    // WorkBuddy sends live tools and permission requests on the
                    // POST stream too. Waiting for its EOF deadlocks permission
                    // approval; consume each event while the turn is running.
                    let mut response = response;
                    let mut buffer = Vec::new();
                    while let Some(bytes) = response
                        .chunk()
                        .await
                        .map_err(|_| anyhow::anyhow!("Local ACP reply failed"))?
                    {
                        buffer.extend_from_slice(&bytes);
                        anyhow::ensure!(buffer.len() <= MAX_FRAME, "ACP reply is too large");
                        while let Some(pos) = buffer.iter().position(|&c| c == b'\n') {
                            let line: Vec<_> = buffer.drain(..=pos).collect();
                            if let Some(raw) = line.strip_prefix(b"data:")
                                && let Ok(event) = serde_json::from_slice(raw)
                            {
                                self.dispatch(event).await;
                            }
                        }
                    }
                } else {
                    let bytes = tokio::time::timeout(Duration::from_secs(30), response.bytes())
                        .await?
                        .map_err(|_| anyhow::anyhow!("Local ACP reply failed"))?;
                    anyhow::ensure!(bytes.len() <= MAX_FRAME, "ACP reply is too large");
                    if let Ok(event) = serde_json::from_slice::<Value>(&bytes)
                        && event.get("jsonrpc").is_some()
                    {
                        self.dispatch(event).await;
                    }
                }
            }
        }
        Ok(())
    }
    pub async fn request(&self, method: &str, params: Value, seconds: u64) -> Result<Value> {
        let id = self.serial.fetch_add(1, Ordering::SeqCst) + 1;
        let (tx, rx) = oneshot::channel();
        self.pending.lock().await.insert(id, tx);
        let result = async {
            self.write(json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}))
                .await?;
            let event = rx.await.context(
                "Agent disconnected. Reconnect and read the conversation before sending again.",
            )?;
            if event.get("error").is_some() {
                bail!(
                    "Native Agent rejected {method}. Check its terminal sign-in and conversation before retrying."
                );
            }
            Ok(event["result"].clone())
        };
        let result = tokio::time::timeout(Duration::from_secs(seconds), result)
            .await
            .context(
                "Agent response timed out. Check the native conversation before sending again.",
            );
        self.pending.lock().await.remove(&id);
        result?
    }
    pub async fn close(&self) {
        self.alive.store(false, Ordering::SeqCst);
        if let Some(reader) = self.reader.lock().await.take() {
            reader.abort();
        }
        self.pending.lock().await.clear();
        match &self.transport {
            Transport::Stdio { child, .. } => {
                let mut child = child.lock().await;
                if let Some(pid) = child.id() {
                    unsafe {
                        libc::kill(-(pid as i32), libc::SIGTERM);
                    }
                }
                if tokio::time::timeout(Duration::from_secs(4), child.wait())
                    .await
                    .is_err()
                {
                    let _ = child.kill().await;
                }
            }
            Transport::Http { api } => {
                let _ = api.json("/api/v1/acp", reqwest::Method::DELETE, None).await;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn post_permission_arrives_before_the_stream_finishes() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let (finish_tx, finish_rx) = oneshot::channel::<()>();
        let server = tokio::spawn(async move {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut request = [0; 4096];
            let mut used = 0;
            while !request[..used].windows(4).any(|bytes| bytes == b"\r\n\r\n") {
                let n = socket.read(&mut request[used..]).await.unwrap();
                assert!(n > 0, "expected complete HTTP request headers");
                used += n;
            }
            assert!(request[..used].starts_with(b"POST "));
            socket.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nTransfer-Encoding: chunked\r\n\r\n").await.unwrap();
            let event = b"data: {\"jsonrpc\":\"2.0\",\"id\":77,\"method\":\"session/request_permission\",\"params\":{}}\n\n";
            socket
                .write_all(format!("{:x}\r\n", event.len()).as_bytes())
                .await
                .unwrap();
            socket.write_all(event).await.unwrap();
            socket.write_all(b"\r\n").await.unwrap();
            finish_rx.await.unwrap();
            socket.write_all(b"0\r\n\r\n").await.unwrap();
        });
        let (tx, mut events) = mpsc::channel(8);
        let rpc = Arc::new(Rpc {
            serial: AtomicU64::new(0),
            pending: Mutex::new(HashMap::new()),
            transport: Transport::Http {
                api: Http {
                    client: crate::network::local_client().unwrap(),
                    base: format!("http://{address}"),
                    password: "test-only".into(),
                    connection: None,
                },
            },
            alive: AtomicBool::new(true),
            notifications: tx,
            reader: Mutex::new(None),
        });
        let owner = rpc.clone();
        let writer = tokio::spawn(async move {
            owner
                .write(json!({"jsonrpc":"2.0","id":1,"method":"session/prompt"}))
                .await
        });
        let event = tokio::time::timeout(Duration::from_secs(2), events.recv())
            .await
            .unwrap()
            .unwrap();
        assert_eq!(event["method"], "session/request_permission");
        assert!(!writer.is_finished());
        finish_tx.send(()).unwrap();
        assert!(writer.await.unwrap().is_ok());
        server.await.unwrap();
    }
    #[tokio::test]
    async fn load_response_cannot_overtake_native_history_replay() {
        let (tx, mut events) = mpsc::channel(8);
        let mut command = Command::new("/bin/sh");
        command.args(["-c",r#"read request
printf '%s\n' '{"jsonrpc":"2.0","method":"session/update","params":{"sessionId":"owned","update":{"sessionUpdate":"user_message_chunk","content":{"type":"text","text":"hello"}}}}'
printf '%s\n' '{"jsonrpc":"2.0","id":1,"result":{}}'
read finished"#]);
        let rpc = Rpc::stdio(command, tx).await.unwrap();
        let owner = rpc.clone();
        let request = tokio::spawn(async move {
            owner
                .request("session/load", json!({"sessionId":"owned"}), 2)
                .await
        });
        let replay = events.recv().await.unwrap();
        assert_eq!(replay["method"], "session/update");
        assert!(!request.is_finished());
        let response = events.recv().await.unwrap();
        assert_eq!(response["id"], 1);
        rpc.resolve(response).await;
        assert!(request.await.unwrap().is_ok());
        rpc.close().await;
    }
    #[tokio::test]
    async fn ambiguous_prompt_timeout_clears_pending_without_replaying() {
        let (tx, _events) = mpsc::channel(8);
        let mut command = Command::new("/bin/cat");
        command.arg("-u");
        let rpc = Rpc::stdio(command, tx).await.unwrap();
        assert!(
            rpc.request("session/prompt", json!({"sessionId":"owned"}), 0)
                .await
                .is_err()
        );
        assert!(rpc.pending.lock().await.is_empty());
        assert_eq!(rpc.serial.load(Ordering::SeqCst), 1);
        rpc.close().await;
    }
}
