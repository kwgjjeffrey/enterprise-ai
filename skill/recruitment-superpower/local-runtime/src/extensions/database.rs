use super::{
    definition::{Caller, Extension, Job, Mode},
    sql,
};
use crate::broker::now;
use anyhow::{Context, Result, ensure};
use rusqlite::{
    Connection, DatabaseName, OpenFlags, OptionalExtension, TransactionBehavior, params,
};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::Path,
};

pub struct Database(Connection);

impl Database {
    pub fn memory() -> Result<Self> {
        Self::init(Connection::open_in_memory()?)
    }

    pub fn open(base: &Path, create: bool) -> Result<Self> {
        let dir = base.join("data");
        if create && !dir.exists() {
            fs::DirBuilder::new().mode(0o700).create(&dir)?;
        }
        ensure!(
            dir.is_dir() && !dir.is_symlink(),
            "Invalid app data directory"
        );
        let path = dir.join("local.sqlite3");
        if create && !path.exists() {
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&path)?;
        }
        ensure!(
            path.is_file() && !path.is_symlink(),
            "Missing app data. Activate the extension first"
        );
        Self::init(Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_WRITE
                | OpenFlags::SQLITE_OPEN_NO_MUTEX
                | OpenFlags::SQLITE_OPEN_NOFOLLOW,
        )?)
    }
    fn init(db: Connection) -> Result<Self> {
        sql::configure(&db)?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS __migrations (seq INTEGER PRIMARY KEY,name TEXT NOT NULL,digest TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS __runs (release TEXT NOT NULL, name TEXT NOT NULL, last_run INTEGER NOT NULL,
                runs INTEGER NOT NULL, failures INTEGER NOT NULL, error TEXT, PRIMARY KEY(release,name));")?;
        Ok(Self(db))
    }

    pub fn prepare(
        &mut self,
        ext: &Extension,
        prior: Option<&Extension>,
        backup: Option<&Path>,
        rollback: bool,
    ) -> Result<()> {
        self.migrate(ext, prior, backup, rollback, false)
    }

    /// Check the actual on-device schema and data before creating a hosted
    /// Page for a recipient. The installer keeps the exclusive lease across
    /// this dry run, the remote install and the real migration.
    pub fn preflight(
        &mut self,
        ext: &Extension,
        prior: Option<&Extension>,
        reuse: bool,
    ) -> Result<()> {
        self.migrate(ext, prior, None, reuse, true)
    }

    fn migrate(
        &mut self,
        ext: &Extension,
        prior: Option<&Extension>,
        backup: Option<&Path>,
        rollback: bool,
        dry_run: bool,
    ) -> Result<()> {
        let applied = self
            .0
            .prepare("SELECT name, digest FROM __migrations ORDER BY seq")?
            .query_map([], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })?
            .collect::<rusqlite::Result<Vec<_>>>()?;
        ensure!(
            rollback || applied.len() <= ext.migrations.len(),
            "Do not remove applied migrations. Use rollback for a prior release"
        );
        for ((name, digest), m) in applied.iter().zip(&ext.migrations) {
            ensure!(
                *name == m.name && *digest == format!("{:x}", Sha256::digest(&m.sql)),
                "Applied migration {name} changed. Append a new migration"
            );
        }
        if !applied.is_empty()
            && applied.len() < ext.migrations.len()
            && let Some(dir) = backup
        {
            // The installer holds the exclusive app lease until it switches both
            // the skill registration and active receipt. Never copy a live WAL.
            let path = dir.join(format!(
                "before-{}-{}.sqlite3",
                applied.len() + 1,
                crate::broker::random()?
            ));
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .open(&path)?;
            self.0.backup(DatabaseName::Main, path, None)?;
        }
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        for (i, m) in ext.migrations.iter().enumerate().skip(applied.len()) {
            sql::migrate(&tx, &m.sql).with_context(|| format!("Migration {} failed", m.name))?;
            tx.execute(
                "INSERT INTO __migrations VALUES (?1,?2,?3)",
                params![i + 1, m.name, format!("{:x}", Sha256::digest(&m.sql))],
            )?;
        }
        for (name, op) in &ext.operations {
            sql::validate(&tx, op).with_context(|| format!("Check query {name}"))?;
        }
        if let Some(prev) = prior {
            for (name, op) in &prev.operations {
                sql::validate(&tx, op).with_context(|| {
                    format!("This upgrade would break query {name} on rollback")
                })?;
            }
        }
        if dry_run {
            tx.rollback()?;
        } else {
            tx.commit()?;
        }
        Ok(())
    }

    pub fn invoke(
        &mut self,
        ext: &Extension,
        release: &str,
        name: &str,
        params: &Value,
        caller: Caller,
    ) -> Result<Value> {
        let op = ext.operation(name, caller)?;
        let behavior = if op.mode == Mode::Write {
            TransactionBehavior::Immediate
        } else {
            TransactionBehavior::Deferred
        };
        let tx = self.0.transaction_with_behavior(behavior)?;
        let result = sql::run(&tx, op, params).with_context(|| format!("Query {name} failed"))?;
        // Event handlers are part of this write, never recursively dispatched.
        // If one fails, neither the source nor its projections become visible.
        if op.mode == Mode::Write && result["changes"] != 0 {
            for (id, job) in &ext.jobs {
                if job.after.as_deref() == Some(name) {
                    execute_job(&tx, ext, job)
                        .with_context(|| format!("After-write job {id} failed"))?;
                    record(&tx, release, id, now(), false)?;
                }
            }
        }
        tx.commit()?;
        Ok(result)
    }

    pub fn scheduled(
        &mut self,
        ext: &Extension,
        release: &str,
        name: &str,
        manual: bool,
    ) -> Result<bool> {
        let job = ext.jobs.get(name).context("Unknown job")?;
        let seconds = job
            .every_seconds
            .context("Only interval jobs can run independently")?;
        let tx = self
            .0
            .transaction_with_behavior(TransactionBehavior::Immediate)?;
        let due = now();
        let previous: Option<u64> = tx
            .query_row(
                "SELECT last_run FROM __runs WHERE release=? AND name=?",
                params![release, name],
                |r| r.get(0),
            )
            .optional()?;
        if !manual && previous.is_some_and(|v| v.saturating_add(seconds) > due && v <= due) {
            return Ok(false);
        }
        let changed = match execute_job(&tx, ext, job) {
            Ok(result) => result["changes"] != 0,
            Err(error) => {
                tx.rollback()?;
                // Back off failed runs. Never retain SQL results or caller data in history.
                record(&self.0, release, name, due, true)?;
                return Err(error);
            }
        };
        record(&tx, release, name, due, false)?;
        tx.commit()?;
        Ok(changed)
    }

    pub fn status(&self, ext: &Extension, release: &str) -> Result<Value> {
        let count: i64 = self
            .0
            .query_row("SELECT count(*) FROM __migrations", [], |r| r.get(0))?;
        let mut jobs = json!({});
        for (name, job) in &ext.jobs {
            let mut data = self
                .0
                .query_row(
                    "SELECT last_run,runs,failures,error FROM __runs WHERE release=? AND name=?",
                    params![release, name],
                    |r| {
                        Ok(
                            json!({"lastRun":r.get::<_,u64>(0)?,"runs":r.get::<_,u64>(1)?,
                    "failures":r.get::<_,u64>(2)?,"error":r.get::<_,Option<String>>(3)?}),
                        )
                    },
                )
                .optional()?
                .unwrap_or_else(|| json!({"runs":0,"failures":0}));
            if let Some(interval) = job.every_seconds {
                data["everySeconds"] = json!(interval);
            }
            if let Some(after) = &job.after {
                data["after"] = json!(after);
            }
            jobs[name] = data;
        }
        Ok(json!({"migrations":count,"jobs":jobs}))
    }
}

fn execute_job(db: &Connection, ext: &Extension, job: &Job) -> Result<Value> {
    sql::run(db, ext.operation(&job.operation, Caller::Job)?, &job.params)
}
fn record(db: &Connection, release: &str, name: &str, time: u64, failed: bool) -> Result<()> {
    db.execute(
        "INSERT INTO __runs VALUES(?1,?2,?3,1,?4,?5)
        ON CONFLICT(release,name) DO UPDATE SET last_run=excluded.last_run,runs=runs+1,
        failures=failures+excluded.failures,error=excluded.error",
        params![
            release,
            name,
            time,
            failed,
            failed.then_some("Job failed. Run it manually to diagnose.")
        ],
    )?;
    Ok(())
}
