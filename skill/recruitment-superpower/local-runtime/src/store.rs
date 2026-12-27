//! Local application credentials and native authorization attempts. Codex owns chat history.
use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{path::Path, sync::Mutex};
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Credential {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: u64,
    pub user: serde_json::Value,
}

pub struct Store {
    connection: Mutex<Connection>,
}
impl Store {
    pub fn open(home: &Path) -> Result<Self> {
        std::fs::create_dir_all(home)?;
        let path = home.join("runtime.sqlite3");
        let connection = Connection::open(&path)?;
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(home, std::fs::Permissions::from_mode(0o700))?;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600))?;
        connection.busy_timeout(std::time::Duration::from_secs(5))?;
        connection.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY,value TEXT NOT NULL); CREATE TABLE IF NOT EXISTS credentials(origin TEXT NOT NULL,user_id TEXT NOT NULL,value TEXT NOT NULL,updated_at INTEGER NOT NULL,PRIMARY KEY(origin,user_id)); CREATE TABLE IF NOT EXISTS authorization(state TEXT PRIMARY KEY,verifier TEXT NOT NULL,redirect_uri TEXT NOT NULL,expected_user TEXT,created_at INTEGER NOT NULL);")?;
        // Execution metadata only: never credentials, arguments, SQL, replies or chat history.
        connection.execute_batch(
            "CREATE TABLE IF NOT EXISTS operation_audit(
            id INTEGER PRIMARY KEY, thread_id TEXT, tab_id TEXT, operation TEXT NOT NULL,
            asset_path TEXT, action_name TEXT, started_at INTEGER NOT NULL,
            status TEXT NOT NULL DEFAULT 'running', duration_ms INTEGER,
            auth_ms INTEGER NOT NULL DEFAULT 0, semantics_ms INTEGER NOT NULL DEFAULT 0,
            browser_ms INTEGER NOT NULL DEFAULT 0, application_ms INTEGER NOT NULL DEFAULT 0);
            CREATE INDEX IF NOT EXISTS operation_audit_thread ON operation_audit(thread_id,id);
            CREATE INDEX IF NOT EXISTS operation_audit_age ON operation_audit(started_at);",
        )?;
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }
    // Older launchers inherited Desktop's client name. A successful operation
    // joined by the local broker to this native thread and browser tab is
    // independent evidence of which application actually started the thread.
    // Keep only a one-way origin receipt when the 7-day journal rolls over.
    pub fn verified_workspace_origin(&self, thread: &str, created_at: i64) -> Result<bool> {
        use sha2::{Digest, Sha256};
        let digest = Sha256::digest(format!("ats_workspace/{thread}/{created_at}"));
        let key = format!("workspace_origin_v1:{digest:x}");
        if self.setting(&key)?.as_deref() == Some("verified") {
            return Ok(true);
        }
        let verified: bool = self.connection.lock().expect("sqlite").query_row(
            "SELECT EXISTS (SELECT 1 FROM operation_audit
             WHERE thread_id=?1 AND started_at>=?2 AND length(tab_id)=36
               AND status='completed' AND asset_path LIKE 'recruitment/%'
               AND operation IN ('action.page','action.function','semantics.view'))",
            params![thread, created_at],
            |row| row.get(0),
        )?;
        if verified {
            self.set(&key, "verified")?;
        }
        Ok(verified)
    }
    pub fn begin_operation(
        &self,
        thread: Option<&str>,
        tab: Option<&str>,
        operation: &str,
        asset: Option<&str>,
        action: Option<&str>,
    ) -> Result<i64> {
        let db = self.connection.lock().expect("sqlite");
        db.execute(
            "DELETE FROM operation_audit WHERE started_at<?1",
            [crate::broker::now().saturating_sub(7 * 86400)],
        )?;
        db.execute("INSERT INTO operation_audit(thread_id,tab_id,operation,asset_path,action_name,started_at) VALUES(?1,?2,?3,?4,?5,?6)", params![thread,tab,operation,asset,action,crate::broker::now()])?;
        Ok(db.last_insert_rowid())
    }
    pub fn operation_stage(&self, id: i64, stage: &str, millis: u64) -> Result<()> {
        let sql = match stage {
            "auth" => "UPDATE operation_audit SET auth_ms=auth_ms+?1 WHERE id=?2",
            "semantics" => "UPDATE operation_audit SET semantics_ms=semantics_ms+?1 WHERE id=?2",
            "browser" => "UPDATE operation_audit SET browser_ms=browser_ms+?1 WHERE id=?2",
            "application" => {
                "UPDATE operation_audit SET application_ms=application_ms+?1 WHERE id=?2"
            }
            _ => anyhow::bail!("Unknown operation stage"),
        };
        self.connection
            .lock()
            .expect("sqlite")
            .execute(sql, params![millis, id])?;
        Ok(())
    }
    pub fn finish_operation(&self, id: i64, status: &str, millis: u64) -> Result<()> {
        self.connection.lock().expect("sqlite").execute(
            "UPDATE operation_audit SET status=?1,duration_ms=?2 WHERE id=?3 AND status='running'",
            params![status, millis, id],
        )?;
        Ok(())
    }
    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        Ok(self
            .connection
            .lock()
            .expect("sqlite")
            .query_row("SELECT value FROM settings WHERE key=?1", [key], |r| {
                r.get(0)
            })
            .optional()?)
    }
    pub fn set(&self, key: &str, value: &str) -> Result<()> {
        self.connection.lock().expect("sqlite").execute("INSERT INTO settings VALUES(?1,?2) ON CONFLICT(key) DO UPDATE SET value=excluded.value",params![key,value])?;
        Ok(())
    }
    pub fn credential(&self, origin: &str, user: Option<&str>) -> Result<Option<Credential>> {
        let result:Option<String>=self.connection.lock().expect("sqlite").query_row("SELECT value FROM credentials WHERE origin=?1 AND (?2 IS NULL OR user_id=?2) ORDER BY updated_at DESC LIMIT 1",params![origin,user],|r|r.get(0)).optional()?;
        Ok(result.map(|s| serde_json::from_str(&s)).transpose()?)
    }
    pub fn save(&self, origin: &str, value: &Credential) -> Result<()> {
        let id = value.user["id"]
            .as_str()
            .ok_or_else(|| anyhow::anyhow!("Authorization user missing"))?;
        self.connection.lock().expect("sqlite").execute("INSERT INTO credentials VALUES(?1,?2,?3,?4) ON CONFLICT(origin,user_id) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at",params![origin,id,serde_json::to_string(value)?,crate::broker::now()])?;
        Ok(())
    }
    pub fn remove(&self, origin: &str, user: Option<&str>) -> Result<()> {
        self.connection.lock().expect("sqlite").execute(
            "DELETE FROM credentials WHERE origin=?1 AND (?2 IS NULL OR user_id=?2)",
            params![origin, user],
        )?;
        Ok(())
    }
    pub fn pending(
        &self,
        state: &str,
        verifier: &str,
        redirect: &str,
        user: Option<&str>,
    ) -> Result<()> {
        let db = self.connection.lock().expect("sqlite");
        db.execute(
            "DELETE FROM authorization WHERE created_at<?1",
            [crate::broker::now() - 180],
        )?;
        db.execute(
            "INSERT INTO authorization VALUES(?1,?2,?3,?4,?5)",
            params![state, verifier, redirect, user, crate::broker::now()],
        )?;
        Ok(())
    }
    pub fn consume(&self, state: &str) -> Result<(String, String, Option<String>)> {
        let mut db = self.connection.lock().expect("sqlite");
        let tx = db.transaction()?;
        let value=tx.query_row("SELECT verifier,redirect_uri,expected_user FROM authorization WHERE state=?1 AND created_at>?2",params![state,crate::broker::now()-180],|r|Ok((r.get(0)?,r.get(1)?,r.get(2)?)))?;
        tx.execute("DELETE FROM authorization WHERE state=?1", [state])?;
        tx.commit()?;
        Ok(value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn journal_counts_each_operation_without_payload_or_credentials() {
        let home = std::env::temp_dir().join(format!(
            "ats-audit-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let store = Store::open(&home).unwrap();
        let a = store
            .begin_operation(
                Some("thread-a"),
                Some("tab-a"),
                "semantics.view",
                Some("recruitment/talent/list"),
                None,
            )
            .unwrap();
        let b = store
            .begin_operation(
                Some("thread-a"),
                Some("tab-a"),
                "action.page",
                Some("recruitment/talent/create"),
                Some("save"),
            )
            .unwrap();
        assert_ne!(a, b);
        store.operation_stage(b, "browser", 17).unwrap();
        store.finish_operation(a, "completed", 3).unwrap();
        store.finish_operation(b, "failed", 20).unwrap();
        let db = store.connection.lock().unwrap();
        let count: i64 = db
            .query_row(
                "SELECT count(*) FROM operation_audit WHERE thread_id='thread-a'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(count, 2);
        let got: (String, i64, i64) = db
            .query_row(
                "SELECT status,duration_ms,browser_ms FROM operation_audit WHERE id=?1",
                [b],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(got, ("failed".to_owned(), 20, 17));
        let columns: Vec<String> = db
            .prepare("PRAGMA table_info(operation_audit)")
            .unwrap()
            .query_map([], |row| row.get(1))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        for forbidden in [
            "params",
            "body",
            "sql",
            "access_token",
            "refresh_token",
            "message",
            "result",
        ] {
            assert!(!columns.iter().any(|name| name == forbidden));
        }
        drop(db);
        drop(store);
        std::fs::remove_dir_all(home).unwrap();
    }
}
