use super::{
    dao::{self, Release},
    model::*,
};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::http::HeaderMap;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};

fn allow_page(access: &AssetAccess, path: &str) -> Result<(), ApiError> {
    if !access.permits(&[path.to_owned()]) {
        return Err(ApiError::Forbidden(
            "This credential cannot manage the page.",
        ));
    }
    Ok(())
}
pub async fn begin(
    s: &Assets,
    actor: UserId,
    access: &AssetAccess,
    manifest: Manifest,
) -> Result<Value, ApiError> {
    manifest.check()?;
    if manifest.components.daemon.is_some() {
        return Err(invalid(
            "New apps use shared local extensions. Update Agent App Builder and remove the standalone daemon.",
        ));
    }
    if let Some(part) = &manifest.components.page {
        let path = format!("users/{actor}/pages/{}", manifest.name);
        allow_page(access, &path)?;
        let page = dao::page(&s.pool, actor, &path).await?;
        if part.build_id != page.id || part.version != page.version {
            return Err(ApiError::Conflict(
                "The app does not reference your current page build.",
            ));
        }
    }
    Ok(dao::begin(&s.pool, actor, &manifest).await?.description())
}

async fn target(
    s: &Assets,
    actor: UserId,
    access: &AssetAccess,
    t: Target,
    sharing: bool,
) -> Result<Value, ApiError> {
    let mut page_path = None;
    let release = match (t.release_id, t.asset_path) {
        (Some(id), None) if t.build_id.is_none() => dao::available(&s.pool, actor, id).await?,
        (None, Some(path)) => {
            allow_page(access, &path)?;
            let page = dao::page(&s.pool, actor, &path).await?;
            if t.build_id.is_some_and(|id| id != page.id) || (sharing && t.build_id.is_none()) {
                return Err(ApiError::Conflict(
                    "The page changed. Reload before sharing.",
                ));
            }
            page_path = Some(path);
            if let Some(app) = dao::for_page(&s.pool, actor, page.id).await? {
                app
            } else if sharing {
                // A pre-existing page has no app manifest. Bind it only on explicit
                // sharing, keeping all ordinary reads side-effect free.
                let m = Manifest {
                    schema_version: 1,
                    name: page.name,
                    title: page.title,
                    version: format!("page-{}", page.id.simple()),
                    source_commit: None,
                    components: Components {
                        page: Some(Page {
                            build_id: page.id,
                            version: page.version,
                        }),
                        ..Default::default()
                    },
                };
                let release = dao::begin(&s.pool, actor, &m).await?;
                dao::publish(&s.pool, actor, release.id).await?
            } else {
                return Ok(
                    json!({"publisher":actor,"owned":true,"shared":false,"assetPath":page_path,"manifest":{"title":page.title,"name":page.name,"version":page.version,"components":{"page":{"buildId":page.id,"version":page.version}}}}),
                );
            }
        }
        _ => return Err(invalid("Specify one page or release.")),
    };
    let owned = release.owner_id == actor;
    let mut info = release.description();
    info["owned"] = json!(owned);
    info["assetPath"] = json!(page_path);
    if sharing {
        if !owned {
            return Err(ApiError::Forbidden(
                "Only the publisher can share this release.",
            ));
        }
        if release.manifest.components.daemon.is_some() {
            return Err(invalid(
                "Publish a local extension before sharing this legacy service.",
            ));
        }
        // Fail before creating a ticket when there is no installer to pin.
        let installer = platform_bytes("install.py").await?;
        let code = dao::invite(&s.pool, &release).await?;
        info["instruction"] = json!(install_instruction(
            &s.application_origin(),
            &release,
            &code,
            &installer
        )?);
        info["shared"] = json!(true);
    } else {
        info["shared"] = json!(owned && dao::sharing(&s.pool, actor, release.id).await?);
    }
    Ok(info)
}
pub async fn detail(
    s: &Assets,
    actor: UserId,
    access: &AssetAccess,
    t: Target,
) -> Result<Value, ApiError> {
    target(s, actor, access, t, false).await
}
pub async fn share(
    s: &Assets,
    actor: UserId,
    access: &AssetAccess,
    t: Target,
) -> Result<Value, ApiError> {
    target(s, actor, access, t, true).await
}

pub(super) async fn platform_bytes(file: &str) -> Result<Vec<u8>, ApiError> {
    let dir = std::env::var_os("AGENT_APP_BUILDER_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| "/opt/recruitment/current/agent-app-builder".into());
    let bytes = tokio::fs::read(dir.join(file))
        .await
        .map_err(|_| ApiError::NotFound("Platform installer unavailable."))?;
    if bytes.is_empty() {
        return Err(ApiError::NotFound("Platform installer unavailable."));
    }
    Ok(bytes)
}

// Only the public platform installer travels over GET. Keep the private ticket
// and the independently pinned manifest digest in the local argument. Never
// put a title, preview, package code or invitation in a download URL.
fn install_instruction(
    origin: &str,
    release: &Release,
    code: &str,
    installer: &[u8],
) -> Result<String, ApiError> {
    let app = &release.manifest;
    let publisher = release.owner_id;
    // Standalone Pages have an internal page-UUID as the manifest version.
    // Show the publisher's build label. The digest still pins the exact build.
    let (label, valid) = match (&app.components.page, &app.source_commit) {
        (Some(page), None) => {
            let slug = |s: &str| {
                (1..=64).contains(&s.len())
                    && s.bytes().all(|c| {
                        c.is_ascii_lowercase() || c.is_ascii_digit() || matches!(c, b'_' | b'-')
                    })
            };
            (&page.version, slug(&app.name) && slug(&page.version))
        }
        _ => (&app.version, name(&app.name) && version(&app.version)),
    };
    let url = url::Url::parse(origin).map_err(|_| invalid("Invalid workspace origin."))?;
    if origin.contains(['\'', '\\'])
        || url.origin().ascii_serialization() != origin
        || !(url.scheme() == "https"
            || (url.scheme() == "http"
                && matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))))
        || !valid
        || code.len() != 64
        || release.digest.len() != 64
    {
        return Err(invalid("Invalid shared release."));
    }
    let pin = hex::decode(format!("{code}{}", release.digest))
        .map_err(|_| invalid("Invalid invitation."))?;
    let ticket = URL_SAFE_NO_PAD.encode(pin);
    let sha = digest(installer);
    Ok(format!(
        "Use Python 3.11+ to download {origin}/downloads/agent-apps/{sha}/install.py and verify the SHA-256 in the URL. Install this Agent App and shared connector under ~/.agents/skills and ~/.local/share.\nuv run --python \">=3.11\" install.py '{publisher}/{}@{}#{ticket}'",
        app.name, label
    ))
}

pub async fn install(
    s: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    t: &Ticket,
) -> Result<Value, ApiError> {
    let release = dao::shared(&s.pool, t).await?;
    let mut info = release.description();
    let mut local = None;
    if let Some(page) = release.manifest.page_id() {
        let (id, path) = if actor == release.owner_id {
            let path = format!("users/{actor}/pages/{}", release.manifest.name);
            allow_page(access, &path)?;
            if dao::page(&s.pool, actor, &path).await?.id != page {
                return Err(ApiError::Conflict(
                    "This is an older page. Open your current version instead.",
                ));
            }
            (page, path)
        } else {
            crate::pages::install_page(
                s,
                actor,
                access,
                headers,
                release.owner_id,
                page,
                release.id,
            )
            .await?
        };
        local = Some(id);
        info["assetPath"] = json!(path);
        info["url"] = json!(format!("{}/mf/{path}", s.application_origin()));
    } else {
        info["url"] = json!(format!(
            "{}/agent-apps?app={}",
            s.application_origin(),
            release.id
        ));
    }
    if actor != release.owner_id {
        dao::bind_install(&s.pool, actor, release.id, local).await?;
    }
    info["userId"] = json!(actor);
    Ok(info)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sharing_only_exposes_a_pinned_install_command() {
        let mut r = Release {
            id: uuid::Uuid::nil(),
            owner_id: "publisher".parse().unwrap(),
            manifest: sqlx::types::Json(Manifest {
                schema_version: 1,
                name: "team-budget".into(),
                title: "Never print $(untrusted)".into(),
                version: "1.2.3".into(),
                source_commit: None,
                components: Components::default(),
            }),
            digest: "7b".repeat(32),
            ready: true,
        };
        let origin = "https://apps.example";
        let code = "f3".repeat(32);
        let script = b"platform installer";
        let prompt = install_instruction(origin, &r, &code, script).unwrap();
        let prefix = format!(
            "Use Python 3.11+ to download https://apps.example/downloads/agent-apps/{}/install.py and verify the SHA-256 in the URL. Install this Agent App and shared connector under ~/.agents/skills and ~/.local/share.\nuv run --python \">=3.11\" install.py 'publisher/team-budget@1.2.3#",
            digest(script)
        );
        assert_eq!(prompt.lines().count(), 2);
        assert!(!prompt.contains("untrusted"));
        let updated = install_instruction(origin, &r, &code, b"updated installer").unwrap();
        assert_ne!(prompt.lines().next(), updated.lines().next());
        assert_eq!(prompt.lines().nth(1), updated.lines().nth(1));
        let ticket = prompt
            .strip_prefix(&prefix)
            .unwrap()
            .strip_suffix('\'')
            .unwrap();
        assert_eq!(
            hex::encode(URL_SAFE_NO_PAD.decode(ticket).unwrap()),
            format!("{code}{}", r.digest)
        );
        for bad in [
            "https://apps.example/'",
            "http://apps.example",
            "https://host'bad",
            "https://guest@host",
        ] {
            assert!(install_instruction(bad, &r, &code, script).is_err());
        }
        r.manifest.version = format!("page-{}", r.id.simple());
        r.manifest.components.page = Some(Page {
            build_id: r.id,
            version: "v1".into(),
        });
        assert!(
            install_instruction(origin, &r, &code, script)
                .unwrap()
                .contains("publisher/team-budget@v1#")
        );
        r.manifest.components.page.as_mut().unwrap().version = "v1' | command".into();
        assert!(install_instruction(origin, &r, &code, script).is_err());
        r.manifest.components.page = None;
        r.manifest.version = "1.2.3".into();
        r.manifest.name = "bad' | command".into();
        assert!(install_instruction(origin, &r, &code, script).is_err());
    }
}
