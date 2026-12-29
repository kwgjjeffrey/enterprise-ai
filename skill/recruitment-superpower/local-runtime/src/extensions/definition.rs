//! The distributable extension contains declarations and SQL only. The caller
//! cannot supply SQL, an executable, a directory, or a database identifier.
use anyhow::{Context, Result, bail, ensure};
use rusqlite::types::Value as Sql;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

pub const MAX_BYTES: usize = 512 * 1024;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Extension {
    pub schema_version: u8,
    pub version: String,
    pub description: String,
    pub migrations: Vec<Migration>,
    pub operations: BTreeMap<String, Operation>,
    pub jobs: BTreeMap<String, Job>,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Migration {
    pub name: String,
    pub sql: String,
}
#[derive(Debug, Deserialize, Serialize, Copy, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Caller {
    Skill,
    Page,
    Job,
}
#[derive(Debug, Deserialize, Serialize, Copy, Clone, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum Mode {
    Read,
    Write,
}
#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Param {
    Text,
    Integer,
    Real,
    Boolean,
}
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Operation {
    pub description: String,
    pub mode: Mode,
    pub callers: Vec<Caller>,
    pub params: BTreeMap<String, Param>,
    pub sql: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Job {
    pub operation: String,
    pub params: Value,
    pub every_seconds: Option<u64>,
    pub after: Option<String>,
}

fn label(s: &str) -> bool {
    !s.trim().is_empty() && s.len() <= 1024 && !s.chars().any(char::is_control)
}

pub fn identifier(s: &str) -> bool {
    s.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
        && s.len() <= 48
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
}

impl Extension {
    pub fn parse(bytes: &[u8]) -> Result<Self> {
        ensure!(bytes.len() <= MAX_BYTES, "Local extension exceeds 512 KiB");
        let ext: Self = serde_json::from_slice(bytes).context("Invalid local extension")?;
        ensure!(
            ext.schema_version == 1 && label(&ext.description),
            "Expected schemaVersion 1 and a short description"
        );
        ensure!(
            ext.version.len() <= 32
                && ext.version.split('.').count() == 3
                && ext
                    .version
                    .split('.')
                    .all(|n| n.parse::<u32>().is_ok_and(|i| i.to_string() == n)),
            "Use a numeric X.Y.Z extension version"
        );
        ensure!(
            (1..=128).contains(&ext.migrations.len())
                && (1..=128).contains(&ext.operations.len())
                && ext.jobs.len() <= 32,
            "Use 1–128 migrations and operations, and up to 32 jobs"
        );
        for (i, migration) in ext.migrations.iter().enumerate() {
            let prefix = format!("{:03}_", i + 1);
            ensure!(
                migration.name.strip_prefix(&prefix).is_some_and(identifier),
                "Expected migration {prefix}<name>.sql"
            );
            check_sql(&migration.name, &migration.sql)?;
        }
        for (name, operation) in &ext.operations {
            ensure!(
                identifier(name) && label(&operation.description),
                "Invalid operation name or description: {name}"
            );
            ensure!(
                !operation.callers.is_empty()
                    && operation
                        .callers
                        .iter()
                        .enumerate()
                        .all(|(i, c)| !operation.callers[..i].contains(c)),
                "Declare distinct callers for {name}"
            );
            ensure!(
                operation.params.len() <= 64 && operation.params.keys().all(|k| identifier(k)),
                "Invalid parameter names for {name}"
            );
            check_sql(name, &operation.sql)?;
        }
        for (name, job) in &ext.jobs {
            ensure!(identifier(name), "Invalid job name: {name}");
            match (&job.after, job.every_seconds) {
                (None, Some(10..=604800)) => {}
                (Some(trigger), None) => {
                    let op = ext
                        .operations
                        .get(trigger)
                        .context("Unknown event source")?;
                    ensure!(
                        op.mode == Mode::Write && op.callers.iter().any(|c| *c != Caller::Job),
                        "Event source must be a foreground write: {trigger}"
                    );
                }
                _ => bail!("Job {name} needs either after or everySeconds (10–604800)"),
            }
            let op = ext.operation(&job.operation, Caller::Job)?;
            ensure!(
                op.mode == Mode::Write,
                "A job must perform a named write: {name}"
            );
            op.bind(&job.params)
                .with_context(|| format!("Invalid job parameters: {name}"))?;
        }
        Ok(ext)
    }

    pub fn operation(&self, name: &str, caller: Caller) -> Result<&Operation> {
        self.operations
            .get(name)
            .filter(|op| op.callers.contains(&caller))
            .with_context(|| format!("No operation {name} is available to {caller:?}"))
    }
}

fn check_sql(name: &str, sql: &str) -> Result<()> {
    ensure!(
        !sql.trim().is_empty() && sql.len() <= 64 * 1024 && !sql.contains('\0'),
        "Expected at most 64 KiB of SQL for {name}"
    );
    Ok(())
}

impl Operation {
    pub fn contract(&self, path: &str) -> Value {
        let fields = self
            .params
            .iter()
            .map(|(name, kind)| {
                let ty = match kind {
                    Param::Text => "string",
                    Param::Integer => "integer",
                    Param::Real => "number",
                    Param::Boolean => "boolean",
                };
                (name.clone(), json!({"type":ty}))
            })
            .collect::<serde_json::Map<_, _>>();
        json!({"asset_path":path,"type":"function","description":self.description,"effect":self.mode,
            "inputSchema":{"type":"object","properties":fields,"required":self.params.keys().collect::<Vec<_>>(),"additionalProperties":false},
            "outputSchema":{"type":"object","properties":{"rows":{"type":"array"},"changes":{"type":"integer"}}}})
    }

    pub fn bind(&self, params: &Value) -> Result<BTreeMap<String, Sql>> {
        let p = params.as_object().context("Parameters must be an object")?;
        ensure!(
            p.len() == self.params.len() && p.keys().all(|k| self.params.contains_key(k)),
            "Supply exactly these parameters: {}",
            self.params.keys().cloned().collect::<Vec<_>>().join(", ")
        );
        self.params
            .iter()
            .map(|(k, kind)| {
                let value = &p[k];
                let v = match kind {
                    Param::Text => value
                        .as_str()
                        .filter(|s| s.len() <= 32 * 1024 && !s.contains('\0'))
                        .map(|s| Sql::Text(s.to_owned())),
                    Param::Integer => value.as_i64().map(Sql::Integer),
                    Param::Real => value.as_f64().filter(|n| n.is_finite()).map(Sql::Real),
                    Param::Boolean => value.as_bool().map(|b| Sql::Integer(i64::from(b))),
                }
                .with_context(|| format!("Invalid {kind:?} value for {k}"))?;
                Ok((k.clone(), v))
            })
            .collect()
    }
}
