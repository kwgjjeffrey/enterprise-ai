//! Read-only, account-scoped preview of an Agent App on this device.
//! The browser can only select a release and one of four fixed previews.
use crate::{AppState, accepts_origin, artifacts};
use anyhow::{Context, Result, ensure};
use axum::{
    extract::{
        Query, State,
        ws::{Message, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    time::Duration,
};
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Target {
    user_id: String,
    release_id: String,
    component: Component,
    view: View,
}
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Component {
    Skill,
    Local,
    Daemon,
}
#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum View {
    Installed,
    Source,
}

pub(super) async fn preview(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
    Query(target): Query<Target>,
) -> Response {
    if !accepts_origin(&headers, &state.origin)
        || !matches!(
            state
                .broker
                .store
                .credential(&state.origin, Some(&target.user_id)),
            Ok(Some(_))
        )
    {
        return StatusCode::FORBIDDEN.into_response();
    }
    let id = &target.release_id;
    if id.len() != 36
        || !id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit()
            }
        })
    {
        return StatusCode::BAD_REQUEST.into_response();
    }
    upgrade
        .max_message_size(512)
        .on_upgrade(move |mut socket| async move {
            let info = tokio::task::spawn_blocking(move || lookup(&state.origin, &target))
                .await
                .ok()
                .and_then(Result::ok);
            let result = match info {
                Some((mut result, Some((base, release)))) => {
                    let live =
                        tokio::time::timeout(Duration::from_millis(800), health(&base, &release))
                            .await;
                    result["state"] = json!("unreachable");
                    if let Ok(Ok(status)) = live {
                        result["state"] = json!("running");
                        result["pid"] = status["pid"].clone();
                        result["uptime"] = status["uptime"].clone();
                        result["tasks"] = status["tasks"].clone();
                    }
                    result
                }
                Some((result, None)) => result,
                None => json!({"state":"unavailable"}),
            };
            let _ = socket.send(Message::Text(result.to_string().into())).await;
            let _ = socket.send(Message::Close(None)).await;
        })
        .into_response()
}

pub(crate) fn digest(parts: &[&str]) -> String {
    let hash = format!("{:x}", Sha256::digest(parts.join("\0").as_bytes()));
    hash[..24].to_owned()
}

pub(crate) fn read(path: &Path, limit: usize) -> Result<Vec<u8>> {
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)?;
    ensure!(file.metadata()?.is_file(), "Expected a regular file");
    let mut bytes = Vec::new();
    file.take(limit as u64).read_to_end(&mut bytes)?;
    Ok(bytes)
}
pub(crate) fn record(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&read(path, 256 * 1024)?)?)
}
fn text(root: &Path, relative: &str) -> Result<String> {
    let file = root.join(relative);
    ensure!(
        file.canonicalize()? == root.canonicalize()?.join(relative),
        "Unexpected link in preview"
    );
    Ok(String::from_utf8_lossy(&read(&file, 16384)?).into_owned())
}

pub(crate) fn home() -> PathBuf {
    std::env::var_os("AGENT_APPS_HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            PathBuf::from(std::env::var_os("HOME").expect("HOME")).join(".local/share/agent-apps")
        })
}

type Preview = (Value, Option<(PathBuf, String)>);
fn lookup(origin: &str, target: &Target) -> Result<Preview> {
    let dir = home();
    let workspace = artifacts::output_dir();
    let filename = format!(
        "{}.json",
        digest(&[origin, &target.user_id, &target.release_id])
    );
    let index = dir.join("index").join(&filename);
    let local = index.is_file()
        && (matches!(target.view, View::Installed) || record(&index)?["source"].is_string());
    let path = if local {
        index
    } else {
        workspace.join(".agent-app-index").join(filename)
    };
    if !path.is_file() {
        return Ok((json!({"state":"missing"}), None));
    }
    let entry = record(&path)?;
    let name = entry["name"].as_str().context("Missing name")?;
    let publisher = entry["publisher"].as_str().context("Missing publisher")?;
    let key = digest(&[origin, &target.user_id, publisher, name]);
    ensure!(
        entry["origin"] == origin
            && entry["userId"] == target.user_id
            && entry["releaseId"] == target.release_id
            && entry["key"] == key,
        "Unrelated release"
    );
    if matches!(target.view, View::Source) {
        let Some(source) = entry["source"].as_str() else {
            return Ok((json!({"state":"missing"}), None));
        };
        let root = PathBuf::from(source).canonicalize()?;
        ensure!(
            publisher == target.user_id
                && (local || root.starts_with(workspace.canonicalize()?))
                && record(&root.join("agent-app.json"))?["name"] == name,
            "Unrelated source"
        );
        let relative = match target.component {
            Component::Skill => "skill/SKILL.md",
            Component::Local => "local/app.json",
            Component::Daemon => "local-runtime/src/main.rs",
        };
        return Ok((
            json!({"state":"source","path":root.join(relative),"preview":text(&root,relative)?}),
            None,
        ));
    }
    let base = dir.join("apps").join(&key);
    let active = base.join("active.json");
    if !active.exists() {
        return Ok((json!({"state":"missing"}), None));
    }
    let r = record(&active)?;
    ensure!(
        r["origin"] == origin
            && r["userId"] == target.user_id
            && r["publisher"] == publisher
            && r["manifest"]["name"] == name,
        "Unrelated activation"
    );
    let component = match target.component {
        Component::Skill => "skill",
        Component::Local => "local",
        Component::Daemon => "daemon",
    };
    let part = &r["manifest"]["components"][component];
    if part.is_null() {
        return Ok((json!({"state":"missing"}), None));
    }
    let version = part["version"].as_str().context("Missing version")?;
    let hash = part["sha256"].as_str().context("Missing checksum")?;
    let id = r["id"].as_str().context("Missing ID")?;
    ensure!(
        hash.len() == 64
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && version.bytes().all(|b| b.is_ascii_digit() || b == b'.')
            && id.len() == 36
            && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-'),
        "Invalid activation"
    );
    let mut data =
        json!({"state":"installed","version":version,"sameRelease":id==target.release_id});
    match target.component {
        Component::Skill => {
            let receipt = record(&base.join("skill/receipt.json"))?;
            let target = PathBuf::from(receipt["target"].as_str().context("Unregistered Skill")?);
            let folder = base
                .join("skill/versions")
                .join(format!("{version}-{hash}"));
            ensure!(
                target.is_symlink()
                    && target.canonicalize()? == folder.canonicalize()?
                    && receipt["manifest"]["sha256"] == hash,
                "Registration changed"
            );
            data["path"] = json!(target);
            data["preview"] = json!(text(&folder, "SKILL.md")?);
            Ok((data, None))
        }
        Component::Local => {
            let app = crate::extensions::Installed::open(&key, origin, &target.user_id, Some(id))?;
            data["path"] = json!(base.join("versions").join(id).join("local.json"));
            data["preview"] = part["preview"].clone();
            if app
                .extension
                .jobs
                .values()
                .any(|job| job.every_seconds.is_some())
            {
                data["scheduled"] = json!(app.enabled());
            }
            Ok((data, None))
        }
        Component::Daemon => {
            let path = base.join("versions").join(id).join("daemon");
            ensure!(path.is_file() && !path.is_symlink(), "Missing service");
            data["path"] = json!(path);
            data["preview"] = part["preview"].clone();
            data["state"] = json!("stopped");
            let live = base
                .join("process.json")
                .is_file()
                .then(|| (base, id.to_owned()));
            Ok((data, live))
        }
    }
}

async fn health(base: &Path, id: &str) -> Result<Value> {
    let session = record(&base.join("process.json"))?;
    let key = session["token"].as_str().context("No local session")?;
    ensure!(
        session["id"] == id && key.len() == 64 && key.bytes().all(|b| b.is_ascii_hexdigit()),
        "Wrong worker"
    );
    let file = home()
        .join("run")
        .join(base.file_name().context("No app")?)
        .with_extension("sock");
    let mut socket = tokio::net::UnixStream::connect(file).await?;
    socket
        .write_all(format!("{key} status\n").as_bytes())
        .await?;
    let mut line = String::new();
    tokio::io::BufReader::new(socket.take(2048))
        .read_line(&mut line)
        .await?;
    let v: Value = serde_json::from_str(&line)?;
    ensure!(
        v["protocol"] == 1
            && v["pid"].is_u64()
            && v["pid"] == session["pid"]
            && v["version"] == session["version"],
        "Wrong session"
    );
    Ok(json!({"pid":v["pid"].as_u64(),"uptime":v["uptime"].as_u64(),"tasks":v["tasks"].as_u64()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_previews_are_device_scoped() {
        assert_ne!(digest(&["o", "a", "b"]), digest(&["o", "ab", ""]));
        assert_eq!(
            digest(&["http://127.0.0.1:4620", "owner", "owner", "notes-lab"]),
            "5cf4cd0ecaf81d3f30ac3780"
        );
        for extra in [r#","file":"/etc/hosts""#, r#","command":"stop""#] {
            let raw = format!(
                r#"{{"releaseId":"r","userId":"u","component":"daemon","view":"installed"{extra}}}"#
            );
            assert!(serde_json::from_str::<Target>(&raw).is_err());
        }
    }
    #[test]
    fn does_not_follow_source_links() {
        let dir = std::env::temp_dir().join(format!("app-preview-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        std::os::unix::fs::symlink("elsewhere", dir.join("skill")).unwrap();
        assert!(text(&dir, "skill/SKILL.md").is_err());
        fs::remove_file(dir.join("skill")).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
