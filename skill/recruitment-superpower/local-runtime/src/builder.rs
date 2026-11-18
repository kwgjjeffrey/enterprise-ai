//! Prepare locked page dependencies without granting the Agent unrestricted networking.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    path::{Path, PathBuf},
    sync::OnceLock,
    time::Duration,
};

fn regular(path: &Path) -> Result<()> {
    ensure!(
        !std::fs::symlink_metadata(path)?.file_type().is_symlink(),
        "Builder inputs must not be symlinks"
    );
    Ok(())
}
fn registry_url(value: &str, directory: &Path) -> Result<()> {
    if let Some(file) = value.strip_prefix("file:vendor/") {
        ensure!(
            !file.contains('/') && !file.contains('\\') && file.ends_with(".tgz"),
            "Only vendored package archives are supported"
        );
        let archive = directory.join("vendor").join(file);
        regular(&archive)?;
        ensure!(
            archive.canonicalize()?.starts_with(directory),
            "Vendor archive escapes the project"
        );
        return Ok(());
    }
    let url = url::Url::parse(value)?;
    ensure!(
        url.scheme() == "https"
            && url.host_str() == Some("registry.npmjs.org")
            && url.username().is_empty()
            && url.password().is_none()
            && url.query().is_none()
            && url.fragment().is_none()
            && url.port_or_known_default() == Some(443)
            && url.path().ends_with(".tgz"),
        "Use locked npm registry packages or vendored Builder archives"
    );
    Ok(())
}
fn validate(directory: &Path) -> Result<()> {
    for name in [".npmrc", "npm-shrinkwrap.json"] {
        ensure!(
            !directory.join(name).exists(),
            "Project npm configuration is not supported by the isolated Builder installer"
        );
    }
    for name in ["package.json", "package-lock.json"] {
        regular(&directory.join(name))?;
    }
    if directory.join("node_modules").exists() {
        regular(&directory.join("node_modules"))?;
    }
    let package: Value = serde_json::from_slice(&std::fs::read(directory.join("package.json"))?)?;
    let lock: Value = serde_json::from_slice(&std::fs::read(directory.join("package-lock.json"))?)?;
    let versions = regex::Regex::new(r"^[~^<>=|* 0-9A-Za-z.+-]+$")?;
    for field in ["dependencies", "devDependencies", "optionalDependencies"] {
        for value in package[field]
            .as_object()
            .into_iter()
            .flat_map(|o| o.values())
        {
            let value = value.as_str().context("Invalid dependency selector")?;
            if value.starts_with("file:") {
                registry_url(value, directory)?;
            } else {
                ensure!(
                    versions.is_match(value),
                    "Only registry versions and vendored archives are supported"
                );
            }
        }
    }
    let packages = lock["packages"]
        .as_object()
        .context("A current npm lock file is required")?;
    ensure!(packages.len() <= 4000, "Dependency lock is too large");
    for package in packages.values() {
        ensure!(
            package["link"] != true,
            "Linked dependencies are unsupported"
        );
        if let Some(url) = package["resolved"].as_str() {
            registry_url(url, directory)?;
        }
    }
    Ok(())
}
pub async fn dependencies(directory: &str) -> Result<Value> {
    static INSTALL: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    let _guard = INSTALL
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await;
    let root = crate::artifacts::output_dir().canonicalize()?;
    let directory = PathBuf::from(directory).canonicalize()?;
    ensure!(
        directory != root && directory.starts_with(&root),
        "Chat page projects must be inside the Agent artifact workspace"
    );
    validate(&directory)?;
    let cache = crate::runtime::home().join("data/builder-npm-cache");
    std::fs::create_dir_all(&cache)?;
    // npm rejects one file loaded as both user and global configuration.
    let config = crate::runtime::home().join("data/builder-npm-config");
    std::fs::create_dir_all(&config)?;
    let user_config = config.join("user.npmrc");
    let global_config = config.join("global.npmrc");
    std::fs::write(&user_config, b"")?;
    std::fs::write(&global_config, b"")?;
    let mut command = tokio::process::Command::new("npm");
    command
        .current_dir(&directory)
        .kill_on_drop(true)
        .env_clear();
    for name in [
        "PATH",
        "HOME",
        "TMPDIR",
        "LANG",
        "LC_ALL",
        "HTTP_PROXY",
        "HTTPS_PROXY",
        "NO_PROXY",
        "http_proxy",
        "https_proxy",
        "no_proxy",
        "SSL_CERT_FILE",
        "SSL_CERT_DIR",
    ] {
        if let Some(value) = std::env::var_os(name) {
            command.env(name, value);
        }
    }
    command
        .args([
            "ci",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            "--registry=https://registry.npmjs.org",
            "--git=/usr/bin/false",
            "--cache",
        ])
        .arg(cache)
        .arg(format!("--userconfig={}", user_config.display()))
        .arg(format!("--globalconfig={}", global_config.display()));
    let result = tokio::time::timeout(Duration::from_secs(150), command.output())
        .await
        .context("Builder dependency installation timed out")??;
    ensure!(
        result.status.success(),
        "Builder dependency installation failed: {}",
        String::from_utf8_lossy(&result.stderr)
            .chars()
            .take(2000)
            .collect::<String>()
    );
    Ok(json!({"ok":true,"installed":true}))
}
fn static_path(build: &str, path: &str) -> Result<String> {
    ensure!(
        regex::Regex::new(r"^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$")?.is_match(build),
        "Invalid page build identifier"
    );
    ensure!(
        !path.is_empty()
            && path.len() < 240
            && path.split('/').all(|part| {
                !part.is_empty()
                    && part != "."
                    && part != ".."
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
            }),
        "Invalid compiled page file path"
    );
    Ok(format!("/page-files/{build}/{path}"))
}

/// Read only compiled page files from this application's fixed origin. The
/// sandbox receives a checksum receipt, never an arbitrary network proxy.
pub async fn verify_file(client: &reqwest::Client, origin: &str, input: &Value) -> Result<Value> {
    let build = input["build_id"]
        .as_str()
        .context("Supply a page build identifier")?;
    let path = input["path"]
        .as_str()
        .context("Supply a compiled file path")?;
    let size = input["size"]
        .as_u64()
        .context("Supply the expected file size")?;
    let expected = input["sha256"]
        .as_str()
        .context("Supply the expected file checksum")?;
    ensure!(
        size <= 20 * 1024 * 1024
            && expected.len() == 64
            && expected.bytes().all(|b| b.is_ascii_hexdigit()),
        "Invalid compiled file manifest"
    );
    let url = format!(
        "{}{}",
        origin.trim_end_matches('/'),
        static_path(build, path)?
    );
    let mut response = client.get(url).send().await?.error_for_status()?;
    let mut received = 0u64;
    let mut hash = Sha256::new();
    while let Some(chunk) = response.chunk().await? {
        received += chunk.len() as u64;
        ensure!(
            received <= size,
            "Published static file is larger than its manifest"
        );
        hash.update(&chunk);
    }
    ensure!(
        received == size && format!("{:x}", hash.finalize()).eq_ignore_ascii_case(expected),
        "Published static file differs from its manifest"
    );
    Ok(json!({"ok":true,"verified":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn static_readback_cannot_escape_the_compiled_build() {
        let build = "27dc6533-6f36-4c06-942e-1ade9db9efc9";
        for path in [
            "../source.ts",
            "/api/auth",
            "a/../../b",
            "%2e%2e/x",
            "x?query=1",
            "https://evil.test/x",
            "a\\b",
        ] {
            assert!(static_path(build, path).is_err(), "{path}");
        }
        assert!(static_path(".sources", "src/page.tsx").is_err());
        assert_eq!(
            static_path(build, "assets/page-123.js").unwrap(),
            format!("/page-files/{build}/assets/page-123.js")
        );
    }
    #[test]
    fn dependency_transport_cannot_use_credentials_or_arbitrary_hosts() {
        let root = Path::new("/tmp");
        for url in [
            "https://evil.example/package.tgz",
            "http://registry.npmjs.org/a.tgz",
            "https://user:secret@registry.npmjs.org/a.tgz",
            "https://registry.npmjs.org/a.tgz?token=x",
            "file:vendor/../../secret.tgz",
            "git+ssh://example/repo",
        ] {
            assert!(registry_url(url, root).is_err(), "{url}");
        }
        assert!(registry_url("https://registry.npmjs.org/react/-/react-19.3.0.tgz", root).is_ok());
    }
}
