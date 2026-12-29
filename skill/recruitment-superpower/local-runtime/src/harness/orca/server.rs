//! Orca Runtime protocol 3. Every call uses the authenticated local transport.
//! In particular never pass a token on the command line or replay a failed write.
use super::random_id;
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    os::unix::fs::{DirBuilderExt, FileTypeExt, MetadataExt},
    path::{Path, PathBuf},
    process::Stdio,
    time::{Duration, SystemTime},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::UnixStream,
    process::{Child, Command},
    sync::Mutex,
    time::{sleep, timeout},
};

static OWNED: Mutex<Option<Child>> = Mutex::const_new(None);
const STRUCTURED: &str = "agent-session.structured.v1";

pub(super) struct Server {
    socket: PathBuf,
    token: String,
    runtime: String,
}

fn owned(path: &Path) -> Result<std::fs::FileType> {
    let meta = std::fs::symlink_metadata(path)?;
    ensure!(
        meta.uid() == unsafe { libc::geteuid() } && meta.mode() & 0o077 == 0,
        "Orca runtime files must be private to this user"
    );
    Ok(meta.file_type())
}

fn executable() -> PathBuf {
    let bundled = Path::new("/Applications/Orca.app/Contents/Resources/bin/orca");
    if bundled.is_file() {
        bundled.into()
    } else {
        "orca".into()
    }
}

impl Server {
    fn discover(profile: &Path) -> Result<Self> {
        let path = profile.join("orca-runtime.json");
        ensure!(owned(&path)?.is_file(), "Invalid Orca discovery file");
        let config: Value = serde_json::from_slice(&std::fs::read(path)?)?;
        let socket = config["transports"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|t| t["kind"] == "unix")
            .and_then(|t| t["endpoint"].as_str())
            .map(PathBuf::from)
            .context("Orca has no local socket")?;
        ensure!(
            socket.is_absolute() && owned(&socket)?.is_socket(),
            "Invalid Orca socket"
        );
        Ok(Self {
            socket,
            token: config["authToken"]
                .as_str()
                .filter(|s| !s.is_empty())
                .context("Missing Orca token")?
                .into(),
            runtime: config["runtimeId"]
                .as_str()
                .context("Missing Orca runtime ID")?
                .into(),
        })
    }

    async fn running(profile: &Path) -> Result<Self> {
        let server = Self::discover(profile)?;
        let status = server.call("status.get", json!({})).await?;
        ensure!(
            status["runtimeProtocolVersion"] == 3
                && status["capabilities"]
                    .as_array()
                    .is_some_and(|list| list.iter().any(|s| s == STRUCTURED)),
            "Update Orca to a version with structured sessions and Runtime protocol 3"
        );
        Ok(server)
    }

    pub(super) async fn connect() -> Result<Self> {
        if let Some(dir) = std::env::var_os("ATS_ORCA_USER_DATA_PATH") {
            return Self::running(Path::new(&dir))
                .await
                .context("Cannot connect to the configured Orca Server");
        }
        let mut child = OWNED.lock().await;
        let profile = crate::runtime::home().join("data/orca");
        std::fs::DirBuilder::new()
            .mode(0o700)
            .recursive(true)
            .create(&profile)?;
        ensure!(owned(&profile)?.is_dir(), "Invalid Orca directory");
        if let Ok(server) = Self::running(&profile).await {
            return Ok(server);
        }
        if child
            .as_mut()
            .is_none_or(|c| c.try_wait().ok().flatten().is_some())
        {
            let mut cmd = Command::new(executable());
            let mut env = crate::agent_context::environment(Path::new(""))?;
            // Browser channels are bound to the turn, never to the shared server.
            env.remove("ATS_PAGE_BRIDGE");
            cmd.args([
                "serve",
                "--bind",
                "127.0.0.1",
                "--port",
                "0",
                "--refuse-public",
                "--no-pairing",
                "--json",
            ])
            .envs(env)
            .env_remove("ATS_PAGE_BRIDGE")
            .env_remove("CODEX_INTERNAL_ORIGINATOR_OVERRIDE")
            .env("ORCA_USER_DATA_PATH", &profile)
            .env("ORCA_SERVE_RUNTIME", "orcad")
            .env("ORCA_TELEMETRY_DISABLED", "1")
            .env("ORCA_DIAGNOSTICS_DISABLED", "1")
            .current_dir(&profile)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
            #[cfg(target_os = "macos")]
            crate::codex::configure_macos_proxy(&mut cmd).await;
            *child = Some(
                cmd.spawn()
                    .context("Install Orca on this Mac, then reconnect")?,
            );
        }
        timeout(Duration::from_secs(90), async {
            loop {
                if let Some(handle) = child.as_mut() && handle.try_wait()?.is_some() {
                    anyhow::bail!("Orca Server exited during startup. Check the Orca installation and reconnect.");
                }
                if let Ok(server) = Self::running(&profile).await {return Ok(server)}
                sleep(Duration::from_millis(250)).await;
            }
        }).await.context("Orca Server did not become ready. Check the local installation and network.")?
    }

    async fn exchange(&self, method: &str, params: Value) -> Result<Value> {
        let id = random_id();
        let mut data = serde_json::to_vec(
            &json!({"id":id,"method":method,"authToken":self.token,"params":params}),
        )?;
        ensure!(data.len() < 1024 * 1024, "Message is too large for Orca");
        data.push(b'\n');
        let mut socket = UnixStream::connect(&self.socket)
            .await
            .context("Orca Server disconnected. Reconnect and check history.")?;
        socket.write_all(&data).await?;
        let mut reader = BufReader::new(socket.take(24 * 1024 * 1024));
        let mut line = Vec::new();
        loop {
            line.clear();
            reader.read_until(b'\n', &mut line).await?;
            ensure!(
                line.last() == Some(&b'\n'),
                "Incomplete Orca response. Check history before sending again."
            );
            let reply: Value = serde_json::from_slice(&line).context("Invalid Orca response")?;
            if reply["_keepalive"] == true {
                continue;
            }
            ensure!(
                reply["id"] == id && reply["_meta"]["runtimeId"] == self.runtime,
                "Orca Server changed. Reconnect and check history."
            );
            return Ok(reply);
        }
    }

    pub(super) async fn call(&self, method: &str, params: Value) -> Result<Value> {
        let mut reply = timeout(Duration::from_secs(30), self.exchange(method, params))
            .await
            .context("Orca did not respond. Check history before sending again.")??;
        if method == "worktree.show" && reply["error"]["code"] == "selector_not_found" {
            return Ok(Value::Null);
        }
        let result = &reply["result"];
        if reply["ok"] != true || result["ok"] == false {
            let code = reply["error"]["code"]
                .as_str()
                .or(result["refusal"]["code"].as_str())
                .filter(|s| {
                    s.len() < 96 && s.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
                })
                .unwrap_or("refused");
            anyhow::bail!(
                "Orca rejected {method} ({code}). Check the conversation before retrying."
            );
        }
        Ok(reply["result"].take())
    }

    pub(super) async fn mutate(
        &self,
        method: &str,
        sid: &str,
        fence: Option<u64>,
        mut fields: Value,
    ) -> Result<Value> {
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)?
            .as_millis();
        let id = format!("{now}-{}", random_id());
        fields["envelope"] = json!({"sessionId":sid,"clientOperationId":id,"expectedRuntimeFence":fence,
            "payloadFingerprint":fingerprint(method,sid,&fields)?});
        let result = self.call(method, fields).await?;
        ensure!(result["ok"] == true, "Invalid Orca acknowledgement");
        if method == "agentSession.send" {
            ensure!(
                result["value"]["clientMessageId"] == id,
                "Orca did not confirm the message ID. Check history."
            );
        }
        Ok(result)
    }
}

fn fingerprint(method: &str, sid: &str, fields: &Value) -> Result<String> {
    let mut payload = json!({"method":method,"sessionId":sid,"fields":fields});
    payload.sort_all_objects();
    Ok(format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&payload)?)
    ))
}

pub(crate) async fn shutdown() {
    if let Some(mut child) = OWNED.lock().await.take()
        && let Some(pid) = child.id()
    {
        // Ask the CLI to shut down its own orcad process; never signal a discovered server.
        unsafe { libc::kill(pid as libc::pid_t, libc::SIGINT) };
        let _ = timeout(Duration::from_secs(5), child.wait()).await;
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn native_fingerprint_includes_sorted_fields_and_utf8() {
        let fields = serde_json::json!({"body":{"kind":"message","role":"user","blocks":[{"type":"text","text":"你好"}]}});
        assert_eq!(
            super::fingerprint("agentSession.send", "ats_0123", &fields).unwrap(),
            "2fbb8b25c9beff97d3f63fc9e3dbcff6a49cdd3353dfd8f82ba597dc9f26d69d"
        );
    }
}
