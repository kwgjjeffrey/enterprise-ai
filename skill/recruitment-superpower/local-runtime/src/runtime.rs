use std::{path::PathBuf, sync::OnceLock};

pub fn home() -> &'static PathBuf {
    static HOME: OnceLock<PathBuf> = OnceLock::new();
    HOME.get_or_init(|| {
        std::env::var_os("RECRUITMENT_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                PathBuf::from(std::env::var_os("HOME").expect("HOME is required"))
                    .join(".local/share/recruitment-superpower")
            })
    })
}

pub fn skill_dir() -> PathBuf {
    std::env::var_os("RECRUITMENT_SKILL_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| home().join("current/skill"))
}

pub fn legacy_roots() -> Vec<PathBuf> {
    std::fs::read(home().join("settings.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|settings| serde_json::from_value(settings["legacyRoots"].clone()).ok())
        .unwrap_or_default()
}

pub fn thread_roots() -> Vec<PathBuf> {
    let mut roots = legacy_roots();
    roots.push(crate::artifacts::output_dir());
    roots
}

pub fn skill_version() -> String {
    std::fs::read(skill_dir().join("skill-project.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|value| value["version"].as_str().map(str::to_owned))
        .unwrap_or_else(|| "unknown".to_owned())
}
