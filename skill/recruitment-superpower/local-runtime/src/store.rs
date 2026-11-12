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
        Ok(Self {
            connection: Mutex::new(connection),
        })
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
