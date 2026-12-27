//! Copy one immutable compiled MF build to the recipient's namespace.
//! Keep manifests and activation checks in the normal Page service. The source
//! checkout, author credentials and data returned at runtime are never copied.
use super::service::{self, Begin, Chunk, File};
use crate::{
    assets::Assets,
    auth::{AssetAccess, UserId},
    http::ApiError,
};
use axum::http::HeaderMap;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::Value;
use uuid::Uuid;

pub(crate) async fn install_page(
    s: &Assets,
    actor: UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    author: UserId,
    source: Uuid,
    release: Uuid,
) -> Result<(Uuid, String), ApiError> {
    let (slug, version, page, files, ready) = service::build(s, author, source).await?;
    if !ready {
        return Err(ApiError::NotFound("The published page is unavailable."));
    }
    let name = format!(
        "{}-{}",
        &slug[..slug.len().min(48)],
        &release.simple().to_string()[..12]
    );
    let files: Vec<File> = serde_json::from_value(files)
        .map_err(|_| ApiError::Invalid("Invalid page manifest.".into()))?;
    let result = service::begin(
        s,
        actor,
        access,
        Begin {
            name,
            version,
            page,
            files: files.clone(),
        },
    )
    .await?;
    let id = serde_json::from_value::<Uuid>(result["id"].clone())
        .map_err(|_| ApiError::Unavailable("Missing new page ID."))?;
    if result["ready"] != true {
        for file in &files {
            let bytes = tokio::fs::read(service::root().join(source.to_string()).join(&file.path))
                .await
                .map_err(|_| ApiError::Unavailable("Shared page files are unavailable."))?;
            if bytes.len() != file.size {
                return Err(ApiError::Conflict("The shared page has changed."));
            }
            for offset in (0..bytes.len().max(1)).step_by(48 * 1024) {
                let chunk = &bytes[offset..bytes.len().min(offset + 48 * 1024)];
                service::upload(
                    s,
                    actor,
                    access,
                    id,
                    Chunk {
                        path: file.path.clone(),
                        offset,
                        content: STANDARD.encode(chunk),
                    },
                )
                .await?;
            }
        }
    }
    let installed: Value = service::activate_build(s, actor, access, headers, id, true).await?;
    let path = installed["assetPath"]
        .as_str()
        .ok_or(ApiError::Unavailable("Missing installed page path."))?;
    Ok((id, path.into()))
}
