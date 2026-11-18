use anyhow::Result;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::{Value, json};
use std::{
    fs::{DirBuilder, OpenOptions},
    io::SeekFrom,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    time::{Duration, Instant},
};
use tokio::{
    fs::File,
    io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt},
};

const REQUEST_BYTES: u64 = 128 * 1024;
const REPLY_TIMEOUT: Duration = Duration::from_secs(180);

pub struct SkillChannel {
    directory: PathBuf,
    request: File,
    reply: File,
    context: File,
    seen: Option<String>,
    pending: Option<(String, Instant)>,
    pub ready: bool,
}

impl SkillChannel {
    pub fn new() -> Result<Self> {
        let mut random = [0; 18];
        SystemRandom::new()
            .fill(&mut random)
            .map_err(|_| anyhow::anyhow!("Could not allocate a private page channel"))?;
        let directory = std::env::temp_dir()
            .canonicalize()?
            .join(format!("ats-page-{}", URL_SAFE_NO_PAD.encode(random)));
        DirBuilder::new().mode(0o700).create(&directory)?;

        // Keep the original file handles. The daemon never follows a path supplied
        // by the sandbox or reopens files that a running script could replace.
        let open = |name| {
            OpenOptions::new()
                .read(true)
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(directory.join(name))
                .map(File::from_std)
        };
        let files = open("request").and_then(|request| {
            open("reply")
                .and_then(|reply| open("context.json").map(|context| (request, reply, context)))
        });
        let (request, reply, context) = match files {
            Ok(files) => files,
            Err(error) => {
                cleanup(&directory);
                return Err(error.into());
            }
        };
        Ok(Self {
            directory,
            request,
            reply,
            context,
            seen: None,
            pending: None,
            ready: false,
        })
    }

    pub fn directory(&self) -> &Path {
        &self.directory
    }

    pub async fn begin_turn(&mut self, context: &Value) -> Result<()> {
        self.request.set_len(0).await?;
        self.reply.set_len(0).await?;
        // Context identifies the page at message time. It never selects the
        // target of an action; invoke_a_page always requires an explicit asset.
        let mut snapshot = json!({});
        for key in ["asset_path", "view", "route", "editor"] {
            snapshot[key] = context[key]
                .as_str()
                .filter(|value| value.len() <= 512)
                .map_or(Value::Null, |value| json!(value));
        }
        snapshot["tab_id"] = context["tab_id"].clone();
        snapshot["user_id"] = context["user_id"].clone();
        snapshot["daemon_pid"] = json!(std::process::id());
        self.context.set_len(0).await?;
        self.context.seek(SeekFrom::Start(0)).await?;
        self.context
            .write_all(format!("{snapshot}\n").as_bytes())
            .await?;
        self.context.flush().await?;
        self.seen = None;
        Ok(())
    }

    pub async fn poll(&mut self) -> Result<Option<Value>> {
        if let Some((_, started)) = &self.pending {
            if started.elapsed() >= REPLY_TIMEOUT {
                self.fail(
                    "PAGE_TIMEOUT",
                    "The page did not confirm the action. Read its state before retrying.",
                )
                .await?;
            }
            return Ok(None);
        }

        self.request.seek(SeekFrom::Start(0)).await?;
        let mut bytes = Vec::new();
        (&mut self.request)
            .take(REQUEST_BYTES + 1)
            .read_to_end(&mut bytes)
            .await?;
        if !bytes.ends_with(b"\n") || bytes.len() > REQUEST_BYTES as usize {
            return Ok(None);
        }
        let Ok(request) = serde_json::from_slice::<Value>(&bytes) else {
            return Ok(None);
        };
        let Some(id) = request["id"].as_str().filter(|id| id.len() == 32) else {
            return Ok(None);
        };
        if self.seen.as_deref() == Some(id) {
            return Ok(None);
        }
        self.seen = Some(id.to_owned());
        self.pending = Some((id.to_owned(), Instant::now()));

        let action = &request["action"];
        if !matches!(
            action["operation"].as_str(),
            Some(
                "runtime.ping"
                    | "builder.dependencies"
                    | "builder.verify-file"
                    | "pages.list"
                    | "semantics.search"
                    | "semantics.view"
                    | "action.page"
                    | "action.function"
                    | "action.sql"
            )
        ) {
            self.fail("INVALID_REQUEST", "Unknown Skill operation.")
                .await?;
            return Ok(None);
        }
        Ok(Some(json!({"id":id,"action":action})))
    }

    pub async fn complete(&mut self, id: &str, result: Value) -> Result<()> {
        if self
            .pending
            .as_ref()
            .is_none_or(|(pending, _)| pending != id)
        {
            return Ok(());
        }
        if !result.is_object() {
            return self
                .fail("INVALID_REPLY", "The page returned an invalid reply.")
                .await;
        }
        self.write_reply(result).await
    }

    pub async fn fail(&mut self, code: &str, message: &str) -> Result<()> {
        self.write_reply(json!({"ok":false,"error":{"code":code,"message":message}}))
            .await
    }

    async fn write_reply(&mut self, result: Value) -> Result<()> {
        if let Some((id, _)) = self.pending.take() {
            let response = json!({"id":id,"result":result});
            self.reply.set_len(0).await?;
            self.reply.seek(SeekFrom::Start(0)).await?;
            self.reply
                .write_all(format!("{response}\n").as_bytes())
                .await?;
            self.reply.flush().await?;
        }
        Ok(())
    }
}

impl Drop for SkillChannel {
    fn drop(&mut self) {
        cleanup(&self.directory);
    }
}

fn cleanup(directory: &Path) {
    let _ = std::fs::remove_file(directory.join("request"));
    let _ = std::fs::remove_file(directory.join("reply"));
    let _ = std::fs::remove_file(directory.join("context.json"));
    let _ = std::fs::remove_dir(directory);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn builder_operations_cross_the_actual_sandbox_channel() -> Result<()> {
        let mut channel = SkillChannel::new()?;
        for operation in ["builder.dependencies", "builder.verify-file"] {
            channel.begin_turn(&json!({})).await?;
            let id = "12345678901234567890123456789012";
            let action = json!({"operation":operation});
            std::fs::write(
                channel.directory().join("request"),
                format!("{}\n", json!({"id":id,"action":action})),
            )?;
            let received = channel
                .poll()
                .await?
                .expect("typed Builder operation is accepted");
            assert_eq!(received["action"], action);
            channel.complete(id, json!({"ok":true})).await?;
        }
        Ok(())
    }
}
