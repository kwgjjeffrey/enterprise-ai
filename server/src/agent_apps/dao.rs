use super::model::{CHUNK, Manifest, Ticket, Upload, digest, invalid};
use crate::{auth::UserId, http::ApiError};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, types::Json};
use uuid::Uuid;

pub const MISSING: ApiError = ApiError::NotFound("App version not found.");
pub const EXPIRED: ApiError = ApiError::NotFound("This invitation is invalid or has been revoked.");

#[derive(sqlx::FromRow)]
pub struct Release {
    pub id: Uuid,
    pub owner_id: UserId,
    pub manifest: Json<Manifest>,
    pub digest: String,
    pub ready: bool,
}
impl Release {
    pub fn description(&self) -> Value {
        json!({"id":self.id,"publisher":self.owner_id,"manifest":self.manifest.0,"digest":self.digest,"componentVersions":self.manifest.versions(),"chunkSize":CHUNK,"ready":self.ready})
    }
}
#[derive(sqlx::FromRow)]
pub struct ActivePage {
    pub id: Uuid,
    pub name: String,
    pub version: String,
    pub title: String,
}
pub async fn page(pool: &PgPool, actor: UserId, path: &str) -> Result<ActivePage, ApiError> {
    sqlx::query_as("SELECT b.id,b.name,b.version,COALESCE(NULLIF(b.page_schema->>'display_name',''),b.name) AS title
 FROM user_pages p JOIN user_page_builds b ON b.id=p.build_id AND b.owner_id=p.owner_id
 WHERE p.owner_id=$1 AND p.asset_path=$2 AND b.ready").bind(actor).bind(path).fetch_optional(pool).await?.ok_or(MISSING)
}
pub async fn begin(pool: &PgPool, actor: UserId, m: &Manifest) -> Result<Release, ApiError> {
    let fingerprint =
        digest(&serde_json::to_vec(&json!(m)).map_err(|_| invalid("Invalid app manifest."))?);
    sqlx::query_as("INSERT INTO agent_app_releases(owner_id,name,version,page_build_id,manifest,digest) VALUES($1,$2,$3,$4,$5,$6)
 ON CONFLICT(owner_id,name,version) DO UPDATE SET version=EXCLUDED.version WHERE agent_app_releases.manifest=EXCLUDED.manifest
 RETURNING id,owner_id,manifest,digest,published_at IS NOT NULL AS ready")
 .bind(actor).bind(&m.name).bind(&m.version).bind(m.page_id()).bind(Json(m)).bind(fingerprint)
 .fetch_optional(pool).await?.ok_or(ApiError::Conflict("A different build has this version. Increment the app version."))
}
pub async fn owned(pool: &PgPool, actor: UserId, id: Uuid) -> Result<Release, ApiError> {
    sqlx::query_as("SELECT id,owner_id,manifest,digest,published_at IS NOT NULL AS ready FROM agent_app_releases WHERE id=$1 AND owner_id=$2")
 .bind(id).bind(actor).fetch_optional(pool).await?.ok_or(MISSING)
}
pub async fn put(
    pool: &PgPool,
    actor: UserId,
    input: &Upload,
    bytes: &[u8],
) -> Result<(), ApiError> {
    if input.component == "daemon" {
        return Err(invalid(
            "Use a shared local extension instead of a standalone daemon.",
        ));
    }
    let mut tx = pool.begin().await?;
    let m:Json<Manifest>=sqlx::query_scalar("SELECT manifest FROM agent_app_releases WHERE id=$1 AND owner_id=$2 AND published_at IS NULL FOR UPDATE")
 .bind(input.release_id).bind(actor).fetch_optional(&mut *tx).await?.ok_or(MISSING)?;
    let (size, _) = m
        .part(&input.component)
        .ok_or_else(|| invalid("Unknown component."))?;
    if input.part >= size.div_ceil(CHUNK) || bytes.len() != (size - input.part * CHUNK).min(CHUNK) {
        return Err(invalid("Unexpected upload part or length."));
    }
    let result=sqlx::query("INSERT INTO agent_app_chunks(release_id,component,part,content) VALUES ($1,$2,$3,$4)
 ON CONFLICT(release_id,component,part) DO UPDATE SET part=EXCLUDED.part WHERE agent_app_chunks.content=EXCLUDED.content")
 .bind(input.release_id).bind(&input.component).bind(input.part as i32).bind(bytes).execute(&mut *tx).await?;
    if result.rows_affected() != 1 {
        return Err(ApiError::Conflict(
            "This part was already uploaded with different content.",
        ));
    }
    tx.commit().await?;
    Ok(())
}
pub async fn publish(pool: &PgPool, actor: UserId, id: Uuid) -> Result<Release, ApiError> {
    let mut tx = pool.begin().await?;
    let mut release:Release=sqlx::query_as("SELECT id,owner_id,manifest,digest,published_at IS NOT NULL AS ready FROM agent_app_releases WHERE id=$1 AND owner_id=$2 FOR UPDATE")
 .bind(id).bind(actor).fetch_optional(&mut *tx).await?.ok_or(MISSING)?;
    if !release.ready {
        let m = &release.manifest;
        if m.components.daemon.is_some() {
            return Err(invalid(
                "Use a shared local extension instead of a standalone daemon.",
            ));
        }
        for component in ["skill", "local"] {
            if let Some((size, hash)) = m.part(component) {
                let mut hasher = Sha256::new();
                for part in 0..size.div_ceil(CHUNK) {
                    let blob:Vec<u8>=sqlx::query_scalar("SELECT content FROM agent_app_chunks WHERE release_id=$1 AND component=$2 AND part=$3")
 .bind(id).bind(component).bind(part as i32).fetch_optional(&mut *tx).await?.ok_or_else(||invalid("Upload every component before publishing."))?;
                    hasher.update(blob);
                }
                if format!("{:x}", hasher.finalize()) != hash {
                    return Err(invalid(
                        "The uploaded component did not match its checksum.",
                    ));
                }
            }
        }
        if let Some(page) = &m.components.page {
            sqlx::query("SELECT 1 FROM user_pages p JOIN user_page_builds b ON b.id=p.build_id WHERE p.owner_id=$1 AND b.owner_id=$1 AND b.id=$2 AND b.name=$3 AND b.version=$4 AND b.ready FOR SHARE OF p")
 .bind(actor).bind(page.build_id).bind(&m.name).bind(&page.version).fetch_optional(&mut *tx).await?.ok_or(ApiError::Conflict("The page changed. Publish against the active build."))?;
        }
        sqlx::query("UPDATE agent_app_releases SET published_at=clock_timestamp() WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
        release.ready = true;
    }
    tx.commit().await?;
    Ok(release)
}
pub async fn for_page(
    pool: &PgPool,
    actor: UserId,
    build: Uuid,
) -> Result<Option<Release>, ApiError> {
    Ok(sqlx::query_as("SELECT r.id,r.owner_id,r.manifest,r.digest,true AS ready FROM agent_app_releases r
 LEFT JOIN agent_app_installs i ON i.release_id=r.id AND i.user_id=$1
 WHERE ((r.owner_id=$1 AND r.page_build_id=$2) OR i.local_page_id=$2) AND r.published_at IS NOT NULL ORDER BY r.published_at DESC LIMIT 1")
 .bind(actor).bind(build).fetch_optional(pool).await?)
}
pub async fn available(pool: &PgPool, actor: UserId, id: Uuid) -> Result<Release, ApiError> {
    sqlx::query_as("SELECT r.id,r.owner_id,r.manifest,r.digest,true AS ready FROM agent_app_releases r
 WHERE r.id=$1 AND r.published_at IS NOT NULL AND (owner_id=$2 OR EXISTS (SELECT FROM agent_app_installs WHERE release_id=r.id AND user_id=$2))")
 .bind(id).bind(actor).fetch_optional(pool).await?.ok_or(MISSING)
}
pub async fn directory(pool: &PgPool, actor: UserId) -> Result<Vec<Value>, ApiError> {
    // Never put Skill text, binary data or invitations on the navigation path.
    Ok(sqlx::query_scalar::<_,Value>("WITH visible AS (
 SELECT r.id,r.name,r.owner_id,r.version,r.published_at,r.manifest,
 CASE WHEN r.owner_id=$1 THEN r.page_build_id ELSE i.local_page_id END AS page_id,
 row_number() OVER(PARTITION BY r.owner_id,r.name ORDER BY r.published_at DESC) AS recency
 FROM agent_app_releases r LEFT JOIN agent_app_installs i ON i.release_id=r.id AND i.user_id=$1
 WHERE r.published_at IS NOT NULL AND (r.owner_id=$1 OR i.user_id IS NOT NULL)
 ), entries AS (
 SELECT v.id,v.name,v.owner_id,v.version,v.manifest->>'title' AS title,v.published_at AS modified,p.asset_path,
 (v.manifest->'components') ? 'skill' AS skill,(v.manifest->'components') ? 'daemon' AS daemon,(v.manifest->'components') ? 'local' AS local_ext
 FROM visible v LEFT JOIN user_pages p ON p.build_id=v.page_id AND p.owner_id=$1
 WHERE v.recency=1 AND (v.page_id IS NULL OR p.asset_path IS NOT NULL)
 UNION ALL
 SELECT NULL,b.name,b.owner_id,b.version,COALESCE(NULLIF(b.page_schema->>'display_name',''),b.name),p.updated_at,p.asset_path,false,false,false
 FROM user_pages p JOIN user_page_builds b ON b.id=p.build_id WHERE p.owner_id=$1 AND b.ready
 AND NOT EXISTS(SELECT FROM visible v WHERE v.page_id=p.build_id)
 )
 SELECT jsonb_build_object('id',id,'name',name,'title',title,'publisher',owner_id,'version',version,'assetPath',asset_path,'skill',skill,'daemon',daemon,'local',local_ext,'owned',owner_id=$1)
 FROM entries ORDER BY modified DESC,name").bind(actor).fetch_all(pool).await?)
}
pub async fn invite(pool: &PgPool, release: &Release) -> Result<String, ApiError> {
    let code = format!("{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple());
    sqlx::query("INSERT INTO agent_app_invites (digest,release_id) VALUES ($1,$2)")
        .bind(digest(code.as_bytes()))
        .bind(release.id)
        .execute(pool)
        .await?;
    Ok(code)
}
pub async fn shared(pool: &PgPool, t: &Ticket) -> Result<Release, ApiError> {
    if t.code.len() != 64 || t.digest.len() != 64 {
        return Err(EXPIRED);
    }
    sqlx::query_as("SELECT r.id,r.owner_id,r.manifest,r.digest,true AS ready FROM agent_app_invites s JOIN agent_app_releases r ON r.id=s.release_id WHERE s.digest=$1 AND r.digest=$2 AND r.published_at IS NOT NULL AND NOT (r.manifest->'components' ? 'daemon')")
 .bind(digest(t.code.as_bytes())).bind(&t.digest).fetch_optional(pool).await?.ok_or(EXPIRED)
}
pub async fn revoke(pool: &PgPool, actor: UserId, id: Uuid) -> Result<u64, ApiError> {
    Ok(sqlx::query("DELETE FROM agent_app_invites s USING agent_app_releases r WHERE r.id=$1 AND r.owner_id=$2 AND s.release_id=r.id")
 .bind(id).bind(actor).execute(pool).await?.rows_affected())
}
pub async fn sharing(pool: &PgPool, actor: UserId, id: Uuid) -> Result<bool, ApiError> {
    Ok(sqlx::query_scalar("SELECT EXISTS(SELECT FROM agent_app_invites s JOIN agent_app_releases r ON s.release_id=r.id WHERE r.id=$1 AND r.owner_id=$2)").bind(id).bind(actor).fetch_one(pool).await?)
}
pub async fn bytes(
    pool: &PgPool,
    id: Uuid,
    component: &str,
    part: usize,
) -> Result<Vec<u8>, ApiError> {
    sqlx::query_scalar(
        "SELECT content FROM agent_app_chunks WHERE release_id=$1 AND component=$2 AND part=$3",
    )
    .bind(id)
    .bind(component)
    .bind(i32::try_from(part).map_err(|_| invalid("Bad part number."))?)
    .fetch_optional(pool)
    .await?
    .ok_or(MISSING)
}
pub async fn bind_install(
    pool: &PgPool,
    actor: UserId,
    id: Uuid,
    page: Option<Uuid>,
) -> Result<(), ApiError> {
    sqlx::query("INSERT INTO agent_app_installs(user_id,release_id,local_page_id) VALUES($1,$2,$3)
 ON CONFLICT(user_id,release_id) DO UPDATE SET local_page_id=EXCLUDED.local_page_id,installed_at=now()")
 .bind(actor).bind(id).bind(page).execute(pool).await?;
    Ok(())
}
