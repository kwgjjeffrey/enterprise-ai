use super::page::Read;
use crate::{
    application::{dao, model::Reference},
    http::ApiError,
    job, talent,
};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

// These records have no numeric revision. Only the visible projection
// contributes, so the version never signals a hidden resume or field change.
fn revision(projection: &Value) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(projection.to_string()))
}

pub async fn candidate(pool: &PgPool, read: Read<'_>, id: Uuid) -> Result<Value, ApiError> {
    read.single()?;
    let (name, headline, company) = talent::dao::reference(pool, id)
        .await?
        .ok_or(ApiError::NotFound("Candidate not found."))?;
    let mut result = json!({"type":"candidate","id":id,"name":name,"headline":headline,"company":company,
        "links":{"applications":format!("sem://ats/candidates/{id}/applications"),
        "schema":"sem://assets/recruitment/tables/talent"},"next":null});
    result["revision"] = json!(revision(&result));
    Ok(result)
}

fn item(row: Reference) -> Value {
    let mut result = json!({"type":"application","id":row.id,
        "path":format!("sem://ats/applications/{}",row.id),
        "stage":row.stage,"status":row.status,"updatedAt":row.updated_at,
        "links":{"candidate":format!("sem://ats/candidates/{}",row.talent_id),
                 "job":format!("sem://ats/jobs/{}",row.job_id)},"next":null});
    result["revision"] = json!(revision(&result));
    result
}

pub async fn application(pool: &PgPool, read: Read<'_>, id: Uuid) -> Result<Value, ApiError> {
    read.single()?;
    let row = dao::reference(pool, read.actor, id)
        .await?
        .ok_or(ApiError::NotFound("Application not found."))?;
    Ok(item(row))
}

pub async fn applications(pool: &PgPool, read: Read<'_>, id: Uuid) -> Result<Value, ApiError> {
    let mut tx = pool.begin().await?;
    sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        .execute(&mut *tx)
        .await?;
    let (count, revision) = dao::reference_revision(&mut tx, read.actor, id).await?;
    let (range, next) = read
        .page(&revision, "updated-desc-id")?
        .window(count as usize, 20)?;
    let rows = dao::references(&mut tx, read.actor, id, range).await?;
    tx.commit().await?;
    let items = rows.into_iter().map(item).collect::<Vec<_>>();
    Ok(
        json!({"type":"applications","revision":revision,"items":items,"next":next,
        "links":{"candidate":format!("sem://ats/candidates/{id}")}}),
    )
}

pub async fn job(pool: &PgPool, read: Read<'_>, id: Uuid) -> Result<Value, ApiError> {
    read.single()?;
    let mut result = job::dao::reference(pool, read.actor, id)
        .await?
        .ok_or(ApiError::NotFound("Job not found."))?;
    result["revision"] = json!(revision(&result));
    result["id"] = json!(id);
    result["type"] = json!("job");
    result["links"] = json!({});
    result["next"] = Value::Null;
    Ok(result)
}
