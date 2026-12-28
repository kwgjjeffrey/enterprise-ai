//! The common daemon is the only long-lived host. App-specific work is bounded
//! SQLite on private databases; it never spawns app code or opens another port.
mod database;
mod definition;
mod registry;
mod socket;
mod sql;
#[cfg(test)]
mod tests;
pub(crate) use socket::connect;

use self::{
    database::Database,
    definition::{Caller, Extension, MAX_BYTES},
    registry::{key_for, keys},
};
use crate::{agent_apps::record, broker::Broker};
use anyhow::{Context, Result, bail, ensure};
pub(super) use registry::Installed;
use serde_json::{Value, json};
use std::{io::Read, sync::Arc, time::Duration};
use tokio::sync::broadcast;

pub type Changes = broadcast::Sender<String>;
pub fn route(action: &Value) -> bool {
    let op = action["operation"].as_str().unwrap_or_default();
    let path = if op == "semantics.search" {
        &action["query"]
    } else {
        &action["asset_path"]
    };
    op == "extension.manage"
        || path
            .as_str()
            .is_some_and(|v| v == "local" || v.starts_with("local/"))
}

// This CLI shares the exact engine with the live process. It needs no login,
// network, database path or shell, and it does not launch the server.
pub fn cli() -> Result<()> {
    let mut input = Vec::new();
    std::io::stdin()
        .take((MAX_BYTES * 2 + 1) as u64)
        .read_to_end(&mut input)?;
    ensure!(input.len() <= MAX_BYTES * 2, "Local check exceeds 1 MiB");
    let v: Value = serde_json::from_slice(&input)?;
    let result = match v["action"].as_str() {
        Some("check") => {
            let ext = Extension::parse(&serde_json::to_vec(&v["bundle"])?)?;
            let mut db = Database::memory()?;
            db.prepare(&ext, None, None, false)?;
            let mut out = vec![];
            if let Some(calls) = v.get("calls") {
                let calls = calls.as_array().context("Use an array of checks")?;
                ensure!(
                    calls.len() <= 100,
                    "Check at most 100 operations in one scenario"
                );
                for step in calls {
                    let result = if let Some(job) = step["job"].as_str() {
                        db.scheduled(&ext, "test", job, true)?;
                        db.status(&ext, "test")?
                    } else {
                        let caller = match step["caller"].as_str() {
                            None | Some("skill") => Caller::Skill,
                            Some("page") => Caller::Page,
                            _ => bail!("Choose page or skill for this test"),
                        };
                        db.invoke(
                            &ext,
                            "test",
                            step["operation"].as_str().context("Specify operation")?,
                            &step["params"],
                            caller,
                        )?
                    };
                    out.push(result);
                }
            }
            json!({"protocol":1,"operations":ext.operations.len(),"jobs":ext.jobs.len(),"results":out})
        }
        Some("prepare") => {
            registry::prepare(
                v["key"].as_str().context("Missing app key")?,
                v["releaseId"].as_str().context("Missing release")?,
                v["rollback"] == true,
                v["dryRun"] == true,
            )?;
            json!({"protocol":1,"prepared":true})
        }
        _ => bail!("Unknown local extension operation"),
    };
    println!("{result}");
    Ok(())
}

fn discover(origin: &str, user: &str, action: &Value) -> Result<Value> {
    let query = action["operation"] == "semantics.search";
    let needle = if query {
        action["query"]
            .as_str()
            .unwrap_or("local")
            .trim_start_matches("local")
            .trim_start_matches('/')
            .to_lowercase()
    } else {
        String::new()
    };
    let path = action["asset_path"]
        .as_str()
        .unwrap_or("local")
        .trim_end_matches('/');
    let mut assets = vec![];
    let mut invalid = 0;
    let kind = action[if query { "kind" } else { "type" }].as_str();
    for key in keys() {
        if kind.is_some_and(|k| k != "function") {
            break;
        }
        let Ok(dir) = registry::directory(&key) else {
            continue;
        };
        let Ok(receipt) = record(&dir.join("active.json")) else {
            continue;
        };
        if receipt["origin"] != origin
            || receipt["userId"] != user
            || !receipt["manifest"]["components"]["local"].is_object()
        {
            continue;
        }
        let Ok(app) = Installed::open(&key, origin, user, None) else {
            invalid += 1;
            continue;
        };
        for (name, op) in &app.extension.operations {
            if !op.callers.contains(&Caller::Skill) {
                continue;
            }
            let address = format!("{}/{name}", app.prefix());
            if !query && path == address {
                return Ok(op.contract(&address));
            }
            if (query
                && format!("{address} {}", op.description)
                    .to_lowercase()
                    .contains(&needle))
                || (!query && address.starts_with(&format!("{path}/")))
            {
                assets.push(json!({"asset_path":address,"type":"function","effect":op.mode,"description":op.description}));
            }
        }
    }
    assets.sort_by(|a, b| a["asset_path"].as_str().cmp(&b["asset_path"].as_str()));
    ensure!(
        query || path == "local" || !assets.is_empty(),
        "No local asset at this path for the connected account"
    );
    let total = assets.len();
    assets.truncate(100);
    let mut result =
        json!({"results":assets,"count":assets.len(),"total":total,"unavailableApps":invalid});
    if query {
        result["query"] = action["query"].clone();
        result["mode"] = json!("keyword");
    }
    Ok(result)
}

fn manage(app: &Installed, action: &Value, changes: &Changes) -> Result<Value> {
    let mut db = app.database()?;
    match action["command"].as_str() {
        Some("start") => app.set_enabled(true)?,
        Some("stop") => app.set_enabled(false)?,
        Some("run-job") => {
            if db.scheduled(
                &app.extension,
                app.release(),
                action["job"].as_str().context("Name a job")?,
                true,
            )? {
                let _ = changes.send(app.key.clone());
            }
        }
        Some("status") => {}
        _ => bail!("Unknown local management command"),
    }
    let mut status = db.status(&app.extension, app.release())?;
    status["scheduled"] = json!(app.enabled());
    status["host"] = json!("shared");
    status["assetPrefix"] = json!(app.prefix());
    Ok(json!({"ok":true,"status":200,"data":status}))
}

pub async fn execute(broker: &Broker, actor: Option<&str>, action: Value) -> Result<Value> {
    let origin = broker.origin.clone();
    let credential = broker
        .store
        .credential(&origin, actor)?
        .context("Connect the workspace account to use local apps")?;
    let user = credential.user["id"]
        .as_str()
        .context("Missing account")?
        .to_owned();
    let changes = broker.changes.clone();
    tokio::task::spawn_blocking(move || match action["operation"].as_str() {
        Some("semantics.view" | "semantics.search") => discover(&origin, &user, &action),
        Some("extension.manage" | "action.function") => {
            let address = action["asset_path"]
                .as_str()
                .context("Missing local asset")?;
            let path = address.split('/').collect::<Vec<_>>();
            let command = action["operation"] == "extension.manage";
            ensure!(
                path.len() == if command { 3 } else { 4 }
                    && path[0] == "local"
                    && !path.contains(&""),
                "Use local/<publisher>/<app>/<operation>"
            );
            let key = key_for(&origin, &user, path[1], path[2]);
            let app = Installed::open(&key, &origin, &user, action["release_id"].as_str())?;
            if command {
                ensure!(
                    action["release_id"] == app.release(),
                    "Manage the active release"
                );
                return manage(&app, &action, &changes);
            }
            let data = app.database()?.invoke(
                &app.extension,
                app.release(),
                path[3],
                &action["params"],
                Caller::Skill,
            )?;
            if data["changes"] != 0 {
                let _ = changes.send(key);
            }
            Ok(json!({"ok":true,"status":200,"data":data}))
        }
        _ => bail!("Local assets support view, search and named function calls"),
    })
    .await?
}

/// One scheduler for all accounts. A due check and the write share an IMMEDIATE
/// transaction, so even two overlapping launches cannot both claim a run.
pub async fn schedule(broker: Arc<Broker>) {
    let mut shutdown = broker.shutdown.subscribe();
    let mut interval = tokio::time::interval(Duration::from_secs(5));
    interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
    loop {
        tokio::select! {
            _=shutdown.recv()=>return,
            _=interval.tick()=>{
                let broker=broker.clone();
                if tokio::task::spawn_blocking(move ||{
                    for key in keys() {
                        if let Err(error)=tick(&broker,&key) {
                            eprintln!("Local schedule {key} unavailable: {error}");
                        }
                    }
                }).await.is_err() { eprintln!("Local scheduler interrupted"); }
            }
        }
    }
}
fn tick(broker: &Broker, key: &str) -> Result<()> {
    let dir = registry::directory(key)?;
    let schedule = dir.join("schedule.json");
    if !schedule.is_file() {
        return Ok(());
    }
    let config = record(&schedule)?;
    if config["enabled"] != true {
        return Ok(());
    }
    let receipt = record(&dir.join("active.json"))?;
    if receipt["id"] != config["releaseId"] || receipt["origin"] != broker.origin {
        return Ok(());
    }
    let user = receipt["userId"].as_str().context("Missing user")?;
    if broker
        .store
        .credential(&broker.origin, Some(user))?
        .is_none()
    {
        return Ok(());
    }
    let app = Installed::open(key, &broker.origin, user, config["releaseId"].as_str())?;
    let mut db = app.database()?;
    for (name, job) in &app.extension.jobs {
        if job.every_seconds.is_some() && app.enabled() {
            match db.scheduled(&app.extension, app.release(), name, false) {
                Ok(true) => {
                    let _ = broker.changes.send(key.to_owned());
                }
                Ok(false) => {}
                Err(_) => eprintln!("Local job {key}/{name} failed. Inspect its status."),
            }
        }
    }
    Ok(())
}
