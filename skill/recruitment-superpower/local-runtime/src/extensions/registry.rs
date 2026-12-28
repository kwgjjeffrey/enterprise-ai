use super::{
    database::Database,
    definition::{Extension, MAX_BYTES},
};
use crate::agent_apps::{digest, home, record};
use anyhow::{Context, Result, ensure};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs::{self, File},
    os::unix::fs::{MetadataExt, OpenOptionsExt},
    path::{Path, PathBuf},
};

pub fn hash(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

pub fn valid_id(id: &str) -> bool {
    id.len() == 36
        && id.bytes().enumerate().all(|(i, b)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                b == b'-'
            } else {
                b.is_ascii_hexdigit() && !b.is_ascii_uppercase()
            }
        })
}

pub fn key_for(origin: &str, user: &str, publisher: &str, app: &str) -> String {
    digest(&[origin, user, publisher, app])
}

pub fn directory(key: &str) -> Result<PathBuf> {
    ensure!(
        key.len() == 24 && key.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid app key"
    );
    // macOS presents /tmp and /var as aliases. Resolve only the owner-selected
    // home, then refuse links below it, including the database's parent.
    let root = home().canonicalize()?.join("apps");
    ensure!(
        root.is_dir() && !root.is_symlink(),
        "Invalid apps directory"
    );
    let path = root.join(key);
    let attrs =
        fs::symlink_metadata(&path).context("Activate this app on the connected device first")?;
    ensure!(
        attrs.is_dir() && attrs.uid() == unsafe { libc::getuid() } && attrs.mode() & 0o022 == 0,
        "Invalid app directory"
    );
    Ok(path)
}

pub fn identity(receipt: &Value, key: &str) -> Result<()> {
    let s = |v: &Value| {
        v.as_str()
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .context("Incomplete app receipt")
    };
    let manifest = &receipt["manifest"];
    ensure!(
        receipt["ready"] == true
            && valid_id(&s(&receipt["id"])?)
            && receipt["digest"] == hash(&serde_json::to_vec(manifest)?)
            && key
                == key_for(
                    &s(&receipt["origin"])?,
                    &s(&receipt["userId"])?,
                    &s(&receipt["publisher"])?,
                    &s(&manifest["name"])?
                ),
        "The app receipt does not match this installation"
    );
    Ok(())
}

pub fn extension(base: &Path, receipt: &Value) -> Result<Extension> {
    let part = &receipt["manifest"]["components"]["local"];
    ensure!(
        part["protocol"] == 1,
        "Missing local extension or unsupported protocol"
    );
    let id = receipt["id"]
        .as_str()
        .filter(|v| valid_id(v))
        .context("Invalid release")?;
    let relative = Path::new("versions").join(id).join("local.json");
    let path = base.join(&relative);
    ensure!(
        path.canonicalize()? == base.canonicalize()?.join(relative)
            && path.metadata()?.len() == part["size"].as_u64().unwrap_or(0),
        "Unexpected local package"
    );
    let bytes = crate::agent_apps::read(&path, MAX_BYTES + 1)?;
    ensure!(
        bytes.len() as u64 == path.metadata()?.len() && part["sha256"] == hash(&bytes),
        "Local extension checksum mismatch"
    );
    let ext = Extension::parse(&bytes)?;
    ensure!(part["version"] == ext.version, "Local version mismatch");
    Ok(ext)
}

/// Used only by the locally installed Builder while it owns install.lock.
/// No browser, conversational tool or remote request can stage a release.
pub fn prepare(key: &str, id: &str, rollback: bool, dry_run: bool) -> Result<()> {
    ensure!(valid_id(id), "Invalid release ID");
    let base = directory(key)?;
    let receipt = record(&base.join("versions").join(id).join("release.json"))?;
    identity(&receipt, key)?;
    ensure!(receipt["id"] == id, "Missing release");
    let ext = extension(&base, &receipt)?;
    let current = base.join("active.json");
    let mut reuse_schema = rollback;
    let old = if current.exists() {
        let value = record(&current)?;
        identity(&value, key)?;
        ensure!(
            !rollback || value["previousId"] == id,
            "Only the previous release can roll back"
        );
        // Reinstalling the current version after a rollback must tolerate
        // additional migrations which have already been checked as compatible.
        reuse_schema |= value["id"] == id && value["digest"] == receipt["digest"];
        if value["manifest"]["components"]["local"].is_object() {
            Some(extension(&base, &value)?)
        } else {
            None
        }
    } else {
        ensure!(!rollback, "No prior release");
        None
    };
    if dry_run {
        return Database::open(&base, false)?.preflight(&ext, old.as_ref(), reuse_schema);
    }
    Database::open(&base, true)?.prepare(&ext, old.as_ref(), Some(&base.join("data")), reuse_schema)
}

pub struct Installed {
    _lease: File,
    pub key: String,
    pub base: PathBuf,
    pub receipt: Value,
    pub extension: Extension,
}

impl Installed {
    pub fn open(key: &str, origin: &str, user: &str, id: Option<&str>) -> Result<Self> {
        let base = directory(key)?;
        let lock = fs::OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
            .open(base.join("install.lock"))?;
        lock.try_lock_shared()
            .context("The app is being updated. Retry when installation completes")?;
        let receipt = record(&base.join("active.json"))?;
        identity(&receipt, key)?;
        ensure!(
            receipt["origin"] == origin
                && receipt["userId"] == user
                && id.is_none_or(|id| receipt["id"] == id),
            "This release is not active for the connected account"
        );
        let extension = extension(&base, &receipt)?;
        Ok(Self {
            _lease: lock,
            key: key.to_owned(),
            base,
            receipt,
            extension,
        })
    }
    pub fn release(&self) -> &str {
        self.receipt["id"].as_str().expect("validated release")
    }
    pub fn prefix(&self) -> String {
        format!(
            "local/{}/{}",
            self.receipt["publisher"].as_str().unwrap(),
            self.receipt["manifest"]["name"].as_str().unwrap()
        )
    }
    pub fn database(&self) -> Result<Database> {
        Database::open(&self.base, false)
    }
    pub fn enabled(&self) -> bool {
        record(&self.base.join("schedule.json"))
            .is_ok_and(|v| v["releaseId"] == self.release() && v["enabled"] == true)
    }
    pub fn set_enabled(&self, enabled: bool) -> Result<()> {
        ensure!(
            !enabled
                || self
                    .extension
                    .jobs
                    .values()
                    .any(|job| job.every_seconds.is_some()),
            "This app has no interval jobs"
        );
        let name = self
            .base
            .join(format!(".schedule-{}", crate::broker::random()?));
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(&name)?;
        serde_json::to_writer(
            &mut f,
            &serde_json::json!({"releaseId":self.release(),"enabled":enabled}),
        )?;
        f.sync_all()?;
        fs::rename(name, self.base.join("schedule.json"))?;
        Ok(())
    }
}
pub fn keys() -> Vec<String> {
    fs::read_dir(home().join("apps"))
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|v| v.len() == 24 && v.bytes().all(|b| b.is_ascii_hexdigit()))
        .collect()
}
