//! Direct local MyFlicker terminal. `flick` is a cloud management CLI, not this protocol.
use anyhow::{Context, Result, bail};
use std::path::PathBuf;
use tokio::process::Command;

pub fn command(
    workspace: &std::path::Path,
    instructions: &str,
    page_dir: &std::path::Path,
) -> Result<Command> {
    let mut candidates = Vec::new();
    if let Some(path) = std::env::var_os("ATS_MYFLICKER_CLI") {
        candidates.push(PathBuf::from(path));
    } else {
        if let Some(path) = std::env::var_os("PATH") {
            candidates.extend(std::env::split_paths(&path).map(|p| p.join("myflicker")));
        }
        let home = PathBuf::from(std::env::var_os("HOME").context("HOME is unavailable")?);
        candidates.extend([
            home.join(".local/bin/myflicker"),
            home.join(".npm-global/bin/myflicker"),
            PathBuf::from("/opt/homebrew/bin/myflicker"),
            PathBuf::from("/usr/local/bin/myflicker"),
        ]);
        if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
            let mut paths: Vec<_> = versions.flatten().map(|v| v.path()).collect();
            paths.sort_by_cached_key(|p| {
                p.file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .trim_start_matches('v')
                    .split('.')
                    .filter_map(|s| s.parse::<u32>().ok())
                    .collect::<Vec<_>>()
            });
            candidates.extend(paths.into_iter().rev().map(|p| p.join("bin/myflicker")));
        }
    }
    let Some(executable) = candidates.into_iter().find(|p| p.is_file()) else {
        bail!("Install the MyFlicker terminal CLI, then reconnect.");
    };
    let target = executable.canonicalize()?;
    let mut command = if matches!(
        target.extension().and_then(|s| s.to_str()),
        Some("js" | "mjs" | "cjs")
    ) {
        let node = executable
            .parent()
            .context("Invalid MyFlicker path")?
            .join("node");
        let mut command = Command::new(if node.is_file() {
            node
        } else {
            PathBuf::from("node")
        });
        command.arg(target);
        command
    } else {
        Command::new(executable)
    };
    let tools = "AskUserQuestion CronCreate CronDelete CronList EnterPlanMode ExitPlanMode TriggerSlashCommand docs_edit docs_read docs_write edit fetch figma_read gitlab_mr glob google_search grep kill_task ls qingluan skill takumi_call task task_output team_get_task todoWrite workflow workflow_status write";
    let disabled: serde_json::Map<String, serde_json::Value> = tools
        .split_whitespace()
        .map(|n| (n.to_owned(), false.into()))
        .collect();
    command
        .arg("acp")
        .arg("--cwd")
        .arg(workspace)
        .arg("--append-system-prompt")
        .arg(instructions)
        .arg("--no-rules")
        .args(["--approval-mode", "default", "--tools"])
        .arg(serde_json::Value::Object(disabled).to_string())
        .current_dir(workspace)
        .env("CODEFLICKER_SELF_UPDATE", "none");
    command.envs(crate::agent_context::environment(page_dir)?);
    Ok(command)
}
