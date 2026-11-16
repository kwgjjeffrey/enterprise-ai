//! Explicit human path selection. No file bytes, directory listings or arbitrary reads.
use anyhow::{Context, Result, bail};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PathKind {
    File,
    Directory,
}

/// Dialogs in this non-windowed macOS application must run on a main thread.
/// A short-lived copy of the signed executable owns the native dialog, while
/// the daemon keeps processing chat events and closes it on disconnection.
pub async fn pick(kind: PathKind) -> Result<Value> {
    let output = tokio::process::Command::new(std::env::current_exe()?)
        .arg("--pick-local-path")
        .arg(match kind {
            PathKind::File => "file",
            PathKind::Directory => "directory",
        })
        .kill_on_drop(true)
        .output()
        .await
        .context("Could not open the native path picker")?;
    if !output.status.success() {
        bail!("The native path picker could not finish. Try choosing the path again.");
    }
    serde_json::from_slice(&output.stdout)
        .context("The native path picker returned an invalid result")
}

pub fn helper(kind: Option<&str>) -> Result<()> {
    #[cfg(target_os = "macos")]
    {
        let dialog = rfd::FileDialog::new().set_title("Choose a local path for your Agent");
        let selected = match kind {
            Some("file") => dialog.pick_file(),
            Some("directory") => dialog.pick_folder(),
            _ => bail!("Unknown path kind"),
        };
        let path = selected.map(|path| path.to_string_lossy().into_owned());
        println!("{}", json!({"path":path}));
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = kind;
        bail!("Native path selection is available in the macOS runtime.");
    }
}
