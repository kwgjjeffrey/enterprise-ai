//! Version-bound authoring files are separate from publicly served compiled MF files.
use super::service::{self, Chunk, File};
use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::{
    Extension, Json,
    extract::{Path, State},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    io::{Read, Seek, SeekFrom, Write},
    path::PathBuf,
};
use uuid::Uuid;

const BLOCK: usize = 48 * 1024;
fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.into())
}
fn storage(id: Uuid) -> PathBuf {
    service::root().join(".sources").join(id.to_string())
}
fn source_path(path: &str) -> bool {
    if !service::path_ok(path) || path.split('/').any(|p| p.starts_with('.')) {
        return false;
    }
    let parts: Vec<_> = path.split('/').collect();
    if parts.len() > 1 && !["src", "sdk", "tooling", "vendor", "public"].contains(&parts[0]) {
        return false;
    }
    let extension = path.rsplit('.').next().unwrap_or("");
    [
        "ts", "tsx", "js", "jsx", "mjs", "cjs", "json", "css", "html", "md", "yaml", "yml", "tgz",
        "svg", "png", "jpg", "jpeg", "woff", "woff2",
    ]
    .contains(&extension)
        && !parts
            .iter()
            .any(|part| ["node_modules", "dist", "target"].contains(part))
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Begin {
    source_sha256: String,
    files: Vec<File>,
    compiled_files: Vec<File>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct ReadRequest {
    asset_path: String,
    #[serde(default)]
    build_id: Option<Uuid>,
    #[serde(default)]
    path: Option<String>,
    #[serde(default)]
    offset: usize,
}

pub(super) async fn begin(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    Json(input): Json<Begin>,
) -> Result<Json<Value>, ApiError> {
    let (name, _, _, compiled, _) = service::build(&s, actor, id).await?;
    service::permit(&access, actor, &name)?;
    if input.source_sha256.len() != 64
        || !input.source_sha256.bytes().all(|b| b.is_ascii_hexdigit())
        || input.files.is_empty()
        || input.files.len() > 1000
        || input
            .files
            .iter()
            .try_fold(0usize, |n, f| n.checked_add(f.size))
            .is_none_or(|n| n > 50 * 1024 * 1024)
    {
        return Err(invalid(
            "Invalid source manifest; use at most 50 MiB / 1,000 files.",
        ));
    }
    let mut seen = HashSet::new();
    if input.files.iter().any(|f| {
        !source_path(&f.path)
            || !seen.insert(&f.path)
            || f.sha256.len() != 64
            || !f.sha256.bytes().all(|b| b.is_ascii_hexdigit())
    }) {
        return Err(invalid(
            "Source includes an invalid path or unsupported project file.",
        ));
    }
    if serde_json::from_value::<Vec<File>>(compiled)
        .map_err(|_| invalid("Invalid compiled manifest."))?
        != input.compiled_files
    {
        return Err(ApiError::Conflict(
            "Source must match this build's compiled file manifest.",
        ));
    }
    let files = json!(input.files);
    let inserted: Option<bool> = sqlx::query_scalar("INSERT INTO user_page_sources(build_id,source_sha256,files) VALUES($1,$2,$3) ON CONFLICT(build_id) DO UPDATE SET build_id=EXCLUDED.build_id WHERE user_page_sources.source_sha256=EXCLUDED.source_sha256 AND user_page_sources.files=EXCLUDED.files RETURNING ready")
        .bind(id).bind(input.source_sha256).bind(files).fetch_optional(&s.pool).await?;
    let ready = inserted.ok_or(ApiError::Conflict(
        "This build already has a different immutable source snapshot.",
    ))?;
    std::fs::create_dir_all(storage(id))
        .map_err(|_| ApiError::Unavailable("Source storage is unavailable."))?;
    Ok(Json(json!({"buildId":id,"ready":ready})))
}
pub(super) async fn upload(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    Json(input): Json<Chunk>,
) -> Result<Json<Value>, ApiError> {
    let (name, ..) = service::build(&s, actor, id).await?;
    service::permit(&access, actor, &name)?;
    let mut tx = s.pool.begin().await?;
    let (manifest, ready): (Value, bool) =
        sqlx::query_as("SELECT files,ready FROM user_page_sources WHERE build_id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(ApiError::NotFound("Source upload not found."))?;
    if ready {
        return Err(ApiError::Conflict("Published source files are immutable."));
    }
    let files: Vec<File> =
        serde_json::from_value(manifest).map_err(|_| invalid("Invalid source manifest."))?;
    let file = files
        .iter()
        .find(|f| f.path == input.path)
        .ok_or_else(|| invalid("Undeclared source file."))?;
    let bytes = STANDARD
        .decode(input.content)
        .map_err(|_| invalid("Invalid source chunk."))?;
    if bytes.len() > BLOCK || input.offset.saturating_add(bytes.len()) > file.size {
        return Err(invalid("Source chunk exceeds the declared size or 48 KiB."));
    }
    let target = storage(id).join(&file.path);
    std::fs::create_dir_all(target.parent().expect("parent"))
        .map_err(|_| ApiError::Unavailable("Source storage is unavailable."))?;
    let mut output = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(target)
        .map_err(|_| ApiError::Unavailable("Source upload failed."))?;
    let size = output
        .metadata()
        .map_err(|_| invalid("Cannot inspect source file."))?
        .len() as usize;
    if size == input.offset {
        output
            .seek(SeekFrom::End(0))
            .map_err(|_| invalid("Source upload failed."))?;
        output
            .write_all(&bytes)
            .map_err(|_| invalid("Source upload failed."))?;
        output
            .sync_all()
            .map_err(|_| invalid("Source upload failed."))?;
    } else if size >= input.offset + bytes.len() {
        output
            .seek(SeekFrom::Start(input.offset as u64))
            .map_err(|_| invalid("Source upload failed."))?;
        let mut prior = vec![0; bytes.len()];
        output
            .read_exact(&mut prior)
            .map_err(|_| invalid("Source upload failed."))?;
        if prior != bytes {
            return Err(ApiError::Conflict("Repeated source chunk differs."));
        }
    } else {
        return Err(ApiError::Conflict("Source upload offset differs."));
    }
    tx.commit().await?;
    Ok(Json(
        json!({"path":file.path,"received":input.offset+bytes.len()}),
    ))
}
pub(super) async fn complete(
    State(s): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let (name, ..) = service::build(&s, actor, id).await?;
    service::permit(&access, actor, &name)?;
    let mut tx = s.pool.begin().await?;
    let manifest: Value =
        sqlx::query_scalar("SELECT files FROM user_page_sources WHERE build_id=$1 FOR UPDATE")
            .bind(id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(ApiError::NotFound("Source upload not found."))?;
    let files: Vec<File> =
        serde_json::from_value(manifest).map_err(|_| invalid("Invalid source manifest."))?;
    for f in &files {
        let b = std::fs::read(storage(id).join(&f.path))
            .map_err(|_| invalid("Upload all source files before completing."))?;
        if b.len() != f.size || format!("{:x}", Sha256::digest(&b)) != f.sha256 {
            return Err(invalid("Source hash/size mismatch."));
        }
    }
    sqlx::query("UPDATE user_page_sources SET ready=true WHERE build_id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"buildId":id,"ready":true})))
}
pub(super) async fn read(
    State(s): State<Assets>,
    Extension(access): Extension<AssetAccess>,
    Json(mut input): Json<ReadRequest>,
) -> Result<Json<Value>, ApiError> {
    input.asset_path = crate::auth::canonical_asset(&s.pool, &input.asset_path).await?;
    // Published MF code is shared through the existing page URL; data access stays actor-scoped.
    if !access.can_query
        || (!input.asset_path.starts_with("users/")
            && !access.permits(std::slice::from_ref(&input.asset_path)))
    {
        return Err(ApiError::Forbidden(
            "This credential cannot read this page source.",
        ));
    }
    let (base, mut result, files) = if input.asset_path.starts_with("users/") {
        let (id,version):(Uuid,String)=if let Some(id)=input.build_id {
            sqlx::query_as("SELECT b.id,b.version FROM user_page_builds b WHERE b.id=$1 AND 'users/'||b.owner_id::text||'/pages/'||b.name=$2 AND b.ready")
                .bind(id).bind(&input.asset_path).fetch_optional(&s.pool).await?
        } else { sqlx::query_as("SELECT b.id,b.version FROM user_pages p JOIN user_page_builds b ON b.id=p.build_id WHERE p.asset_path=$1 AND b.ready").bind(&input.asset_path).fetch_optional(&s.pool).await? }
            .ok_or(ApiError::NotFound("Published page not found."))?;
        let (manifest, sha): (Value, String) = sqlx::query_as(
            "SELECT files,source_sha256 FROM user_page_sources WHERE build_id=$1 AND ready",
        )
        .bind(id)
        .fetch_optional(&s.pool)
        .await?
        .ok_or(ApiError::NotFound("Source was not saved for this build."))?;
        let files: Vec<File> =
            serde_json::from_value(manifest).map_err(|_| invalid("Invalid source manifest."))?;
        (
            storage(id),
            json!({"assetPath":input.asset_path,"kind":"project","buildId":id,"version":version,"sourceSha256":sha,"files":files}),
            files,
        )
    } else {
        let base = std::env::var_os("ATS_PAGE_SOURCE_DIR")
            .map(PathBuf::from)
            .or_else(|| {
                std::env::current_exe()
                    .ok()
                    .and_then(|p| p.parent().map(|p| p.join("page-sources")))
            })
            .ok_or(ApiError::Unavailable("Page source storage is unavailable."))?;
        let index: Value = serde_json::from_slice(
            &std::fs::read(base.join("index.json"))
                .map_err(|_| ApiError::NotFound("Page source is unavailable."))?,
        )
        .map_err(|_| invalid("Invalid platform source index."))?;
        if !index["assets"]
            .as_array()
            .is_some_and(|assets| assets.iter().any(|a| a == &input.asset_path))
        {
            return Err(ApiError::NotFound("Page source not found."));
        }
        let files: Vec<File> = serde_json::from_value(index["files"].clone())
            .map_err(|_| invalid("Invalid platform source index."))?;
        (
            base.join("files"),
            json!({"assetPath":input.asset_path,"kind":"reference","version":index["version"],"files":files}),
            files,
        )
    };
    if let Some(path) = input.path {
        let file = files
            .iter()
            .find(|f| f.path == path)
            .ok_or(ApiError::NotFound("Source file not found."))?;
        if input.offset > file.size {
            return Err(invalid("Source offset exceeds the file size."));
        }
        let mut f = std::fs::File::open(base.join(&path))
            .map_err(|_| ApiError::Unavailable("Source file is unavailable."))?;
        f.seek(SeekFrom::Start(input.offset as u64))
            .map_err(|_| invalid("Source read failed."))?;
        let mut b = vec![0; BLOCK.min(file.size - input.offset)];
        f.read_exact(&mut b)
            .map_err(|_| invalid("Source read failed."))?;
        result = json!({"assetPath":input.asset_path,"buildId":result["buildId"],"version":result["version"],"path":path,"offset":input.offset,"content":STANDARD.encode(&b),"size":file.size,"sha256":file.sha256});
    }
    Ok(Json(result))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_paths_are_project_files_without_credentials_or_traversal() {
        for p in [
            ".env",
            "src/../secret.ts",
            ".git/config",
            "node_modules/a/index.js",
            "server/main.rs",
            "src/.env.json",
            "src/dist/a.js",
        ] {
            assert!(!source_path(p), "{p}");
        }
        for p in [
            "src/page.tsx",
            "package.json",
            "package-lock.json",
            "vendor/recruitment-page-abc.tgz",
            "tooling/check.ts",
        ] {
            assert!(source_path(p), "{p}");
        }
    }
}
