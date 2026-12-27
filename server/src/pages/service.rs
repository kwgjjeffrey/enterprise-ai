use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::http::HeaderMap;
use base64::{Engine, engine::general_purpose::STANDARD};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{collections::HashSet, path::PathBuf};
use uuid::Uuid;

#[derive(Deserialize, Serialize, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct File {
    pub(super) path: String,
    pub(super) size: usize,
    pub(super) sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Begin {
    pub(super) name: String,
    pub(super) version: String,
    pub(super) page: Value,
    pub(super) files: Vec<File>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Chunk {
    pub(super) path: String,
    pub(super) offset: usize,
    pub(super) content: String,
}
fn invalid(message: &str) -> ApiError {
    ApiError::Invalid(message.into())
}
pub fn root() -> PathBuf {
    std::env::var_os("ATS_PAGE_FILES")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/opt/recruitment/user-pages"))
}
pub(super) fn path_ok(path: &str) -> bool {
    !path.is_empty()
        && path.len() < 240
        && !path.starts_with('/')
        && path.split('/').all(|part| {
            !part.is_empty()
                && part != "."
                && part != ".."
                && part
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
        })
}
fn slug(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"_-".contains(&b))
}
fn asset(actor: crate::auth::UserId, name: &str) -> String {
    format!("users/{actor}/pages/{name}")
}
pub(super) fn permit(
    access: &AssetAccess,
    actor: crate::auth::UserId,
    name: &str,
) -> Result<(), ApiError> {
    if access.permits(&[asset(actor, name)]) {
        Ok(())
    } else {
        Err(ApiError::Forbidden(
            "This credential cannot manage this page.",
        ))
    }
}
type Build = (String, String, Value, Value, bool);
type ExistingVersion = (Uuid, Value, Value, bool);
pub(super) async fn build(
    s: &Assets,
    actor: crate::auth::UserId,
    id: Uuid,
) -> Result<Build, ApiError> {
    sqlx::query_as("SELECT name,version,page_schema,files,ready FROM user_page_builds WHERE id=$1 AND owner_id=$2").bind(id).bind(actor).fetch_optional(&s.pool).await?.ok_or(ApiError::NotFound("Build not found."))
}
pub async fn begin(
    s: &Assets,
    actor: crate::auth::UserId,
    access: &AssetAccess,
    input: Begin,
) -> Result<Value, ApiError> {
    if !slug(&input.name)
        || !slug(&input.version)
        || input.files.is_empty()
        || input.files.len() > 150
        || input
            .files
            .iter()
            .try_fold(0usize, |total, file| total.checked_add(file.size))
            .is_none_or(|total| total > 20 * 1024 * 1024)
    {
        return Err(invalid(
            "Invalid page name/version or build exceeds 20 MiB / 150 files.",
        ));
    }
    permit(access, actor, &input.name)?;
    let mut seen = HashSet::new();
    for file in &input.files {
        if !path_ok(&file.path)
            || is_source(&file.path)
            || !seen.insert(&file.path)
            || file.sha256.len() != 64
            || !file.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        {
            return Err(invalid("Invalid file manifest."));
        }
    }
    if !seen.contains(&"mf-manifest.json".to_owned())
        || input.page["views"]["main"].is_null()
        || input.page["default_view"] != "main"
        || input.page["description"]
            .as_str()
            .is_none_or(|v| v.is_empty())
    {
        return Err(invalid(
            "A generated MF manifest and a main page schema are required.",
        ));
    }
    let files = json!(input.files);
    if let Some(runtime) = input.page.get("runtime")
        && (runtime["protocol"] != "recruitment-page" || runtime["version"] != 1)
    {
        return Err(invalid("Unsupported page runtime protocol."));
    }
    let prior:Option<ExistingVersion>=sqlx::query_as("SELECT id,page_schema,files,ready FROM user_page_builds WHERE owner_id=$1 AND name=$2 AND version=$3").bind(actor).bind(&input.name).bind(&input.version).fetch_optional(&s.pool).await?;
    let (id, ready) = if let Some((id, page, previous, ready)) = prior {
        if page != input.page || previous != files {
            return Err(ApiError::Conflict(
                "This immutable version already contains different files.",
            ));
        }
        (id, ready)
    } else {
        sqlx::query_as("INSERT INTO user_page_builds(owner_id,name,version,page_schema,files) VALUES($1,$2,$3,$4,$5) ON CONFLICT(owner_id,name,version) DO UPDATE SET version=EXCLUDED.version WHERE user_page_builds.page_schema=EXCLUDED.page_schema AND user_page_builds.files=EXCLUDED.files RETURNING id,ready").bind(actor).bind(&input.name).bind(&input.version).bind(input.page).bind(files).fetch_optional(&s.pool).await?.ok_or(ApiError::Conflict("This immutable version already contains different files."))?
    };
    std::fs::create_dir_all(root().join(id.to_string()))
        .map_err(|_| ApiError::Unavailable("Page storage is unavailable."))?;
    Ok(
        json!({"id":id,"assetPath":asset(actor,&input.name),"namespace":format!("users/{actor}"),"version":input.version,"ready":ready}),
    )
}
pub async fn upload(
    s: &Assets,
    actor: crate::auth::UserId,
    access: &AssetAccess,
    id: Uuid,
    input: Chunk,
) -> Result<Value, ApiError> {
    let mut tx = s.pool.begin().await?;
    sqlx::query("SELECT id FROM user_page_builds WHERE id=$1 AND owner_id=$2 FOR UPDATE")
        .bind(id)
        .bind(actor)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(ApiError::NotFound("Build not found."))?;
    let (name, _, _, files, ready) = build(s, actor, id).await?;
    permit(access, actor, &name)?;
    if ready {
        return Err(ApiError::Conflict("Published build files are immutable."));
    }
    let files: Vec<File> =
        serde_json::from_value(files).map_err(|_| invalid("Invalid stored manifest."))?;
    let file = files
        .iter()
        .find(|f| f.path == input.path)
        .ok_or_else(|| invalid("Undeclared file."))?;
    let bytes = STANDARD
        .decode(input.content)
        .map_err(|_| invalid("Invalid base64 chunk."))?;
    if bytes.len() > 48 * 1024 || input.offset.saturating_add(bytes.len()) > file.size {
        return Err(invalid("Chunk exceeds the declared file size or 48 KiB."));
    }
    let target = root().join(id.to_string()).join(&file.path);
    std::fs::create_dir_all(target.parent().expect("parent"))
        .map_err(|_| ApiError::Unavailable("Page storage is unavailable."))?;
    use std::io::{Read, Seek, SeekFrom, Write};
    let mut output = std::fs::OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(target)
        .map_err(|_| ApiError::Unavailable("Page storage is unavailable."))?;
    let size = output
        .metadata()
        .map_err(|_| invalid("Cannot inspect uploaded file."))?
        .len() as usize;
    if size == input.offset {
        output
            .seek(SeekFrom::End(0))
            .map_err(|_| invalid("Upload failed."))?;
        output
            .write_all(&bytes)
            .map_err(|_| invalid("Upload failed."))?;
        output.sync_all().map_err(|_| invalid("Upload failed."))?;
    } else if size >= input.offset + bytes.len() {
        output
            .seek(SeekFrom::Start(input.offset as u64))
            .map_err(|_| invalid("Upload failed."))?;
        let mut prior = vec![0; bytes.len()];
        output
            .read_exact(&mut prior)
            .map_err(|_| invalid("Upload failed."))?;
        if prior != bytes {
            return Err(ApiError::Conflict(
                "A repeated chunk differs from uploaded bytes.",
            ));
        }
    } else {
        return Err(ApiError::Conflict(
            "Upload offset does not match the stored file.",
        ));
    }
    tx.commit().await?;
    Ok(json!({"path":file.path,"received":input.offset+bytes.len()}))
}
pub async fn activate(
    s: &Assets,
    actor: crate::auth::UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    id: Uuid,
) -> Result<Value, ApiError> {
    activate_build(s, actor, access, headers, id, false).await
}
pub(super) async fn activate_build(
    s: &Assets,
    actor: crate::auth::UserId,
    access: &AssetAccess,
    headers: &HeaderMap,
    id: Uuid,
    fresh: bool,
) -> Result<Value, ApiError> {
    let (name, version, mut page, files, _) = build(s, actor, id).await?;
    permit(access, actor, &name)?;
    let mut tx = s.pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(asset(actor, &name))
        .execute(&mut *tx)
        .await?;
    // A shared release can add a page or reuse its own installation. It
    // never replaces an existing private page, even during a concurrent build.
    if fresh
        && sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS(SELECT FROM user_pages WHERE asset_path=$1 AND build_id<>$2)",
        )
        .bind(asset(actor, &name))
        .bind(id)
        .fetch_one(&mut *tx)
        .await?
    {
        return Err(ApiError::Conflict(
            "A different page already has this name.",
        ));
    }
    sqlx::query("SELECT id FROM user_page_builds WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_one(&mut *tx)
        .await?;
    let files: Vec<File> =
        serde_json::from_value(files).map_err(|_| invalid("Invalid manifest."))?;
    for file in &files {
        let bytes = std::fs::read(root().join(id.to_string()).join(&file.path))
            .map_err(|_| invalid("Upload all declared files before activation."))?;
        if bytes.len() != file.size || format!("{:x}", Sha256::digest(&bytes)) != file.sha256 {
            return Err(invalid("Uploaded file hash/size mismatch."));
        }
    }
    let manifest: Value = serde_json::from_slice(
        &std::fs::read(root().join(id.to_string()).join("mf-manifest.json"))
            .map_err(|_| invalid("Missing MF manifest."))?,
    )
    .map_err(|_| invalid("Invalid MF manifest."))?;
    validate_manifest(&manifest, &files)?;
    if let Some(runtime) = page.get("runtime") {
        if runtime["remote"] != manifest["name"] {
            return Err(invalid("Page protocol and MF remote identity differ."));
        }
        let compiled: Value = serde_json::from_slice(
            &std::fs::read(root().join(id.to_string()).join("page.json"))
                .map_err(|_| invalid("Missing compiled page.json."))?,
        )
        .map_err(|_| invalid("Invalid compiled page.json."))?;
        if compiled != page || !files.iter().any(|f| f.path == "page.json") {
            return Err(invalid(
                "The page contract differs from the compiled artifact.",
            ));
        }
    }
    if manifest["exposes"]
        .as_array()
        .is_none_or(|v| !v.iter().any(|e| e["name"] == "Page"))
    {
        return Err(invalid("MF must expose ./Page."));
    }
    let path = asset(actor, &name);
    let route = format!("/mf/{path}");
    page["asset_path"] = json!(path);
    page["invocation"] =
        json!({"kind":"page","target":"recruitment","route":route,"handler":"mf-page"});
    // A single authored schema generates both runtime behavior and public semantics.
    let mut public = page["publication"].clone();
    if public["schema_version"] != 4 || public["type"] != "page" {
        return Err(invalid("Publish the page schema's generated v4 semantics."));
    }
    public["invocation"] = json!({"kind":"page","target":"recruitment","route":route,"handler":"mf-page","surface":"main","default_section":"main","navigation":{}});
    s.call(
        headers,
        "/v1/assets",
        Some(&json!({"asset_path":path,"source":public.to_string()})),
    )
    .await?;
    sqlx::query("UPDATE user_page_builds SET ready=true WHERE id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    sqlx::query("INSERT INTO user_pages(asset_path,owner_id,build_id) VALUES($1,$2,$3) ON CONFLICT(asset_path) DO UPDATE SET build_id=EXCLUDED.build_id,updated_at=now() WHERE user_pages.owner_id=EXCLUDED.owner_id").bind(&path).bind(actor).bind(id).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(
        json!({"assetPath":path,"namespace":format!("users/{actor}"),"buildId":id,"version":version,"status":"active","url":format!("{}/pages/{path}",s.application_origin()),"workspaceUrl":format!("{}/mf/{path}",s.application_origin())}),
    )
}
fn validate_manifest(manifest: &Value, files: &[File]) -> Result<(), ApiError> {
    let entry = &manifest["metaData"]["remoteEntry"];
    let path = format!(
        "{}{}",
        entry["path"].as_str().unwrap_or(""),
        entry["name"].as_str().unwrap_or("")
    );
    if entry["type"] != "module"
        || !(path.ends_with(".js") || path.ends_with(".mjs"))
        || !files.iter().any(|f| f.path == path)
        || manifest["name"].as_str().is_none_or(|v| v.is_empty())
        || manifest["metaData"]["publicPath"] != "auto"
    {
        return Err(invalid(
            "MF requires a declared module entry and an automatic relative public path.",
        ));
    }
    for expose in manifest["exposes"].as_array().into_iter().flatten() {
        for kind in ["js", "css"] {
            for mode in ["sync", "async"] {
                for value in expose["assets"][kind][mode]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    if value
                        .as_str()
                        .is_none_or(|p| !files.iter().any(|f| f.path == p))
                    {
                        return Err(invalid("An MF asset is missing from the upload manifest."));
                    }
                }
            }
        }
    }
    Ok(())
}
fn is_source(path: &str) -> bool {
    [".ts", ".tsx", ".jsx", ".vue", ".svelte"]
        .iter()
        .any(|extension| path.to_ascii_lowercase().ends_with(extension))
}
pub async fn open(s: &Assets, path: &str) -> Result<Value, ApiError> {
    let path = crate::auth::canonical_asset(&s.pool, path).await?;
    let path = path.as_str();
    let row:Option<(Uuid,String,Value)>=sqlx::query_as("SELECT b.id,b.version,b.page_schema FROM user_pages p JOIN user_page_builds b ON b.id=p.build_id WHERE p.asset_path=$1 AND b.ready").bind(path).fetch_optional(&s.pool).await?;
    let (id, version, mut page) = row.ok_or(ApiError::NotFound("Published page not found."))?;
    page["asset_path"] = json!(path);
    page["invocation"] = json!({"kind":"page","target":"recruitment","route":format!("/mf/{path}"),"handler":"mf-page"});
    Ok(
        json!({"assetPath":path,"buildId":id,"version":version,"manifest":format!("/page-files/{id}/mf-manifest.json"),"page":page,"daemonUrl":std::env::var("ATS_PAGE_DAEMON_URL").unwrap_or_else(|_|"ws://127.0.0.1:4184/api/pages".into())}),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn file_paths_cannot_escape_a_build() {
        for p in ["../x", "/x", "a/../b", "a//b", "a\\b", "a?b", "a#b"] {
            assert!(!path_ok(p), "{p}")
        }
        assert!(path_ok("assets/Page-a12.js"));
    }
}
