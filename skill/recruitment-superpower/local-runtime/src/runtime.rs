use std::{
    path::{Path, PathBuf},
    sync::OnceLock,
};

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
    let user_home = PathBuf::from(std::env::var_os("HOME").expect("HOME is required"));
    registered_skill_dir(home(), &user_home)
}

fn registered_skill_dir(runtime_home: &Path, user_home: &Path) -> PathBuf {
    // The installer owns this registration. Ignore legacy environment values that
    // exposed releases/<hash>/skill, and never canonicalize the registered link.
    std::fs::read(runtime_home.join("settings.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|settings| settings["skillTarget"].as_str().map(PathBuf::from))
        .unwrap_or_else(|| user_home.join(".agents/skills/recruitment-superpower"))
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

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn registered_entry_preserves_the_symlink_path() {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("recruitment-entry-{}-{unique}", std::process::id()));
        let store = root.join("store");
        let release = store.join("releases/version/skill");
        let entry = root.join(".agents/skills/recruitment-superpower");
        std::fs::create_dir_all(&release).unwrap();
        std::fs::create_dir_all(entry.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(&release, &entry).unwrap();
        std::fs::write(
            store.join("settings.json"),
            serde_json::to_vec(&serde_json::json!({"skillTarget":entry})).unwrap(),
        )
        .unwrap();
        assert_eq!(registered_skill_dir(&store, &root), entry);
        assert_ne!(
            registered_skill_dir(&store, &root),
            entry.canonicalize().unwrap()
        );
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn missing_registration_uses_the_standard_agent_entry() {
        let root = Path::new("/unconfigured-user");
        assert_eq!(
            registered_skill_dir(&root.join("store"), root),
            root.join(".agents/skills/recruitment-superpower")
        );
    }
}
