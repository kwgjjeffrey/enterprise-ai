use super::model::Configuration;
use crate::http::ApiError;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub async fn read(pool: &PgPool) -> Result<Configuration, ApiError> {
    let value: sqlx::types::Json<Configuration> =
        sqlx::query_scalar("SELECT value FROM workspace_settings WHERE key='departments'")
            .fetch_one(pool)
            .await?;
    Ok(value.0)
}

// Job writes hold SHARE until their snapshot has committed. Configuration writes
// hold UPDATE through snapshot repair, so a job can never commit a stale path.
pub async fn lock(conn: &mut PgConnection, write: bool) -> Result<Configuration, ApiError> {
    let sql = if write {
        "SELECT value FROM workspace_settings WHERE key='departments' FOR UPDATE"
    } else {
        "SELECT value FROM workspace_settings WHERE key='departments' FOR SHARE"
    };
    let value: sqlx::types::Json<Configuration> = sqlx::query_scalar(sql).fetch_one(conn).await?;
    Ok(value.0)
}

pub async fn persist(conn: &mut PgConnection, config: &Configuration) -> Result<(), ApiError> {
    sqlx::query("UPDATE workspace_settings SET value=$1,updated_at=now() WHERE key='departments'")
        .bind(sqlx::types::Json(config))
        .execute(&mut *conn)
        .await?;
    sqlx::query("UPDATE jobs j SET department=n->>'name',department_ref=jsonb_build_object('id',n->>'id','name',n->>'name','fullPath',n->'fullPath'),updated_at=now() FROM jsonb_array_elements($1::jsonb) n WHERE j.department_ref->>'id'=n->>'id' AND j.department_ref IS DISTINCT FROM jsonb_build_object('id',n->>'id','name',n->>'name','fullPath',n->'fullPath')")
        .bind(json!(config.nodes)).execute(conn).await?;
    Ok(())
}

pub async fn has_people(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM org_people WHERE department_id=$1)")
        .bind(id)
        .fetch_one(conn)
        .await
}

pub async fn referenced(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM jobs WHERE (department_ref->'fullPath') @> $1::jsonb)",
    )
    .bind(json!([id]))
    .fetch_one(conn)
    .await
}

pub fn snapshot(node: &super::model::Department) -> Value {
    json!({"id":node.id,"name":node.name,"fullPath":node.full_path})
}
