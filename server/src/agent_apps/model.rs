use crate::http::ApiError;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub const CHUNK: usize = 192 * 1024;
pub fn invalid(s: &str) -> ApiError {
    ApiError::Invalid(s.into())
}
pub fn digest(value: &[u8]) -> String {
    format!("{:x}", Sha256::digest(value))
}
fn hex(s: &str, len: usize) -> bool {
    s.len() == len
        && s.bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}
pub(super) fn name(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 64
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b))
}
pub(super) fn version(s: &str) -> bool {
    s.len() <= 32
        && s.split('.').count() == 3
        && s.split('.').all(|n| {
            !n.is_empty()
                && n.bytes().all(|b| b.is_ascii_digit())
                && (n == "0" || !n.starts_with('0'))
        })
}
fn text(s: &str, max: usize) -> bool {
    !s.trim().is_empty()
        && s.len() <= max
        && !s.chars().any(|c| c.is_control() && !"\n\t\r".contains(c))
}

#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Manifest {
    pub schema_version: u8,
    pub name: String,
    pub title: String,
    pub version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_commit: Option<String>,
    pub components: Components,
}
#[derive(Deserialize, Serialize, Debug, Default)]
#[serde(deny_unknown_fields)]
pub struct Components {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page: Option<Page>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skill: Option<Skill>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub daemon: Option<Daemon>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub local: Option<Local>,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Local {
    pub version: String,
    pub protocol: u8,
    pub size: usize,
    pub sha256: String,
    pub preview: String,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Page {
    pub build_id: Uuid,
    pub version: String,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Skill {
    pub name: String,
    pub version: String,
    pub repository: String,
    pub size: usize,
    pub sha256: String,
    pub preview: String,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Daemon {
    pub version: String,
    pub platform: String,
    pub protocol: u8,
    pub size: usize,
    pub sha256: String,
    pub preview: String,
}
impl Manifest {
    pub fn check(&self) -> Result<(), ApiError> {
        let c = &self.components;
        if self.schema_version != 1
            || !name(&self.name)
            || !text(&self.title, 256)
            || self.title.chars().any(char::is_control)
            || !version(&self.version)
            || self.source_commit.as_ref().is_none_or(|s| !hex(s, 40))
            || (c.page.is_none() && c.skill.is_none() && c.daemon.is_none() && c.local.is_none())
        {
            return Err(invalid(
                "An app needs a name, title, version, source commit and at least one component.",
            ));
        }
        if let Some(s) = &c.skill
            && (!name(&s.name)
                || !version(&s.version)
                || !text(&s.preview, 16384)
                || s.repository.len() > 200
                || s.repository.split('/').count() != 2
                || s.repository.split('/').any(|part| {
                    part.is_empty()
                        || part.starts_with('.')
                        || !part
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                }))
        {
            return Err(invalid("Invalid Skill metadata."));
        }
        if let Some(d) = &c.daemon
            && (!version(&d.version)
                || !text(&d.preview, 8192)
                || d.protocol != 1
                || !matches!(
                    d.platform.as_str(),
                    "darwin-arm64" | "darwin-x86_64" | "linux-arm64" | "linux-x86_64"
                ))
        {
            return Err(invalid(
                "Unsupported daemon platform, protocol or description.",
            ));
        }
        if let Some(l) = &c.local
            && (c.daemon.is_some()
                || !version(&l.version)
                || !text(&l.preview, 8192)
                || l.protocol != 1
                || l.size > 512 * 1024)
        {
            return Err(invalid(
                "Invalid local extension. Use the shared daemon protocol without native executables.",
            ));
        }
        for key in ["skill", "daemon", "local"] {
            if let Some((size, hash)) = self.part(key)
                && (!(1..=32 * 1024 * 1024).contains(&size) || !hex(hash, 64))
            {
                return Err(invalid("Invalid component size or checksum."));
            }
        }
        Ok(())
    }
    pub fn page_id(&self) -> Option<Uuid> {
        self.components.page.as_ref().map(|p| p.build_id)
    }
    pub fn part(&self, key: &str) -> Option<(usize, &str)> {
        match key {
            "skill" => self
                .components
                .skill
                .as_ref()
                .map(|s| (s.size, s.sha256.as_str())),
            "local" => self
                .components
                .local
                .as_ref()
                .map(|l| (l.size, l.sha256.as_str())),
            "daemon" => self
                .components
                .daemon
                .as_ref()
                .map(|d| (d.size, d.sha256.as_str())),
            _ => None,
        }
    }
    pub fn versions(&self) -> Value {
        let mut v = json!({});
        if let Some(p) = &self.components.page {
            v["page"] = json!(p.version);
        }
        if let Some(s) = &self.components.skill {
            v["skill"] = json!(s.version);
        }
        if let Some(l) = &self.components.local {
            v["local"] = json!(l.version);
        }
        if let Some(d) = &self.components.daemon {
            v["daemon"] = json!(d.version);
        }
        v
    }
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Upload {
    pub release_id: Uuid,
    pub component: String,
    pub part: usize,
    pub content: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Id {
    pub release_id: Uuid,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Target {
    pub release_id: Option<Uuid>,
    pub asset_path: Option<String>,
    pub build_id: Option<Uuid>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct Ticket {
    pub code: String,
    pub digest: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Download {
    pub code: String,
    pub digest: String,
    pub component: String,
    pub part: usize,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_named_immutable_components() {
        let mut v = json!({"schemaVersion":1,"name":"notes","title":"Notes","sourceCommit":"a".repeat(40),"version":"1.2.3","components":{}});
        let valid = |v: &Value| {
            serde_json::from_value::<Manifest>(v.clone()).is_ok_and(|m| m.check().is_ok())
        };
        assert!(!valid(&v));
        v["components"]["daemon"] = json!({"version":"1.0.0","platform":"darwin-arm64","protocol":1,"size":1,"sha256":"b".repeat(64),"preview":"Notes"});
        assert!(valid(&v));
        v["components"]["local"] = json!({"version":"1.0.0","protocol":1,"size":1,"sha256":"b".repeat(64),"preview":"Local notes"});
        assert!(!valid(&v));
        let mut current = v.clone();
        current["components"]
            .as_object_mut()
            .unwrap()
            .remove("daemon");
        assert!(valid(&current));
        current["components"]["local"]["size"] = json!(524289);
        assert!(!valid(&current));
        v["components"]["daemon"]["command"] = json!("test");
        assert!(!valid(&v));
        v["components"] = json!({"page":{"version":"123","buildId":Uuid::new_v4()}});
        assert!(valid(&v));
        v["name"] = json!("../notes");
        assert!(!valid(&v));
    }
}
