//! WorkBuddy desktop credential delegation; never copy or replace its login.
use super::{
    acp::{Http, Rpc},
    random_id,
};
use anyhow::{Context, Result};
use serde_json::{Value, json};
use std::{
    os::unix::fs::{FileTypeExt, MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::Arc,
    time::Duration,
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
    sync::{Mutex, mpsc},
};

pub struct Desktop {
    pipe: Mutex<BufReader<UnixStream>>,
    id: String,
    runtime: Mutex<Option<String>>,
    pid: Mutex<Option<u32>>,
}
fn sha1(value: &str) -> String {
    ring::digest::digest(&ring::digest::SHA1_FOR_LEGACY_USE_ONLY, value.as_bytes())
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}
fn owned(path: &Path, kind: &str) -> Result<()> {
    let m = std::fs::symlink_metadata(path)
        .context("Open a local task in the signed-in WorkBuddy desktop, then reconnect.")?;
    anyhow::ensure!(
        m.uid() == unsafe { libc::geteuid() } && m.permissions().mode() & 0o022 == 0,
        "WorkBuddy task service ownership could not be verified"
    );
    anyhow::ensure!(
        match kind {
            "dir" => m.is_dir(),
            "socket" => m.file_type().is_socket(),
            _ => m.is_file() && m.len() <= 65536,
        },
        "Invalid WorkBuddy task service metadata"
    );
    Ok(())
}
impl Desktop {
    async fn request(&self, method: &str, params: Value) -> Result<Value> {
        let mut pipe = self.pipe.lock().await;
        // Requests are serialized on this private connection.
        let id = random_id();
        pipe.get_mut()
            .write_all(
                format!(
                    "{}\n",
                    json!({"jsonrpc":"2.0","id":id,"method":method,"params":params})
                )
                .as_bytes(),
            )
            .await?;
        pipe.get_mut().flush().await?;
        tokio::time::timeout(Duration::from_secs(180), async {
            loop {
                let mut line = String::new();
                let n = (&mut *pipe).read_line(&mut line).await?;
                anyhow::ensure!(
                    n > 0 && line.len() <= 4 * 1024 * 1024,
                    "WorkBuddy task service disconnected"
                );
                let event: Value = serde_json::from_str(&line)?;
                if event["id"] == id && event.get("method").is_none() {
                    anyhow::ensure!(
                        event.get("error").is_none(),
                        "WorkBuddy task service rejected the owned runtime request"
                    );
                    return Ok(event["result"].clone());
                }
            }
        })
        .await?
    }
    pub async fn start(
        workspace: &Path,
        instructions: &str,
        page_dir: &Path,
        notifications: mpsc::Sender<Value>,
    ) -> Result<(Arc<Rpc>, Http, Arc<Self>)> {
        let home = PathBuf::from(std::env::var_os("HOME").context("HOME is unavailable")?);
        let config = home.join(".workbuddy");
        let uid = unsafe { libc::geteuid() };
        let root = std::env::temp_dir()
            .join(format!("wb-{}", &sha1(&uid.to_string())[..6]))
            .join(&sha1(&config.to_string_lossy())[..12]);
        owned(&root, "dir")?;
        let meta = root.join("sidecar.pid");
        owned(&meta, "file")?;
        let identity: Value = serde_json::from_slice(&std::fs::read(meta)?)?;
        let uuid = identity["controlPipeUuid"].as_str().unwrap_or("");
        anyhow::ensure!(
            identity["version"] == 6
                && uuid.len() == 8
                && uuid.bytes().all(|b| b.is_ascii_hexdigit()),
            "Update ATS for this WorkBuddy task service version"
        );
        let address = root.join(format!("sidecar-{uuid}.sock"));
        owned(&address, "socket")?;
        let desktop = Arc::new(Self {
            pipe: Mutex::new(BufReader::new(UnixStream::connect(address).await?)),
            id: format!("ats-{}", random_id()),
            runtime: Mutex::new(None),
            pid: Mutex::new(None),
        });
        let result = desktop
            .launch(workspace, instructions, page_dir, notifications)
            .await;
        if result.is_err() {
            let _ = desktop.close().await;
        }
        result.map(|(rpc, http)| (rpc, http, desktop))
    }
    async fn launch(
        &self,
        workspace: &Path,
        instructions: &str,
        page_dir: &Path,
        notifications: mpsc::Sender<Value>,
    ) -> Result<(Arc<Rpc>, Http)> {
        let bundle =
            Path::new("/Applications/WorkBuddy.app/Contents/Resources/app.asar.unpacked/cli");
        anyhow::ensure!(
            bundle.join("bin/codebuddy").is_file(),
            "Install WorkBuddy Desktop, then reconnect"
        );
        let config = PathBuf::from(std::env::var_os("HOME").context("HOME is unavailable")?)
            .join(".workbuddy");
        let secret = format!("{}{}", random_id(), random_id());
        let mut env = json!({"ELECTRON_RUN_AS_NODE":"1","WORKBUDDY_CONFIG_DIR":config,"CODEBUDDY_CONFIG_DIR":config,
            "CODEBUDDY_GATEWAY_PASSWORD":secret,"CODEBUDDY_GATEWAY_AUTH":"password","CODEBUDDY_FORCE_LITE_WB_BUNDLE":"1",
            "ACC_PRODUCT_CONFIG_PATH":bundle.join("product.json"),"DISABLE_AUTOUPDATER":"1"});
        for (key, value) in crate::agent_context::environment(page_dir)? {
            env[key] = json!(value.to_string_lossy());
        }
        let args = json!([
            bundle.join("bin/codebuddy"),
            "--serve",
            "--acp",
            "--host",
            "127.0.0.1",
            "--auth",
            "password",
            "--permission-mode",
            "default",
            "--strict-mcp-config",
            "--mcp-config",
            "{\"mcpServers\":{}}",
            "--tools",
            "Bash,Read",
            "--append-system-prompt",
            instructions
        ]);
        let result=self.request("session.create",json!({"sessionId":self.id,"command":"/Applications/WorkBuddy.app/Contents/MacOS/Electron","args":args,"cwd":workspace,"port":0,"env":env})).await?;
        *self.runtime.lock().await = result["runtimeId"].as_str().map(str::to_owned);
        *self.pid.lock().await = result["pid"].as_u64().and_then(|n| n.try_into().ok());
        let endpoint = url::Url::parse(result["acpEndpoint"].as_str().unwrap_or(""))?;
        anyhow::ensure!(
            result["sessionId"] == self.id
                && self.runtime.lock().await.is_some()
                && endpoint.scheme() == "http"
                && endpoint.host_str() == Some("127.0.0.1")
                && endpoint.port().is_some()
                && endpoint.path() == "/api/v1/acp"
                && endpoint.username().is_empty()
                && endpoint.password().is_none()
                && endpoint.query().is_none()
                && endpoint.fragment().is_none(),
            "WorkBuddy returned an invalid owned runtime endpoint"
        );
        let client = crate::network::local_client()?;
        let mut http = Http {
            client,
            base: format!("http://127.0.0.1:{}", endpoint.port().unwrap()),
            password: secret,
            connection: None,
        };
        let connection = http
            .json(
                "/api/v1/acp/connect",
                reqwest::Method::POST,
                Some(&json!({})),
            )
            .await?;
        let field = |key| -> Result<String> {
            let value = connection[key].as_str().unwrap_or("");
            anyhow::ensure!(
                !value.is_empty() && !value.contains(['\r', '\n']),
                "Invalid ACP connection credentials"
            );
            Ok(value.to_owned())
        };
        http.connection = Some((field("connectionId")?, field("sessionToken")?));
        let rpc = Rpc::http(http.clone(), notifications).await?;
        Ok((rpc, http))
    }
    pub async fn close(&self) -> Result<()> {
        let mut params = json!({"sessionId":self.id});
        if let Some(id) = self.runtime.lock().await.take() {
            params["expectedRuntimeId"] = json!(id);
        }
        self.request("session.kill", params).await?;
        if let Some(pid) = self.pid.lock().await.take() {
            for _ in 0..100 {
                if unsafe { libc::kill(pid as i32, 0) } != 0 {
                    return Ok(());
                }
                tokio::time::sleep(Duration::from_millis(50)).await;
            }
            anyhow::bail!("WorkBuddy has not confirmed its owned ATS runtime stopped");
        }
        Ok(())
    }
}
