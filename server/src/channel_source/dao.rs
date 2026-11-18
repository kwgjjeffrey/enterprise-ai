use super::model::Configuration;
use crate::http::ApiError;
use serde_json::{Value, json};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub async fn read(pool: &PgPool) -> Result<Configuration, ApiError> {
    let value: sqlx::types::Json<Configuration> =
        sqlx::query_scalar("SELECT value FROM workspace_settings WHERE key='channel_sources'")
            .fetch_one(pool)
            .await?;
    Ok(value.0)
}

// Application writes hold SHARE until their snapshot has committed. Configuration writes
// hold UPDATE through snapshot repair, so an application can never commit a stale path.
pub async fn lock(conn: &mut PgConnection, write: bool) -> Result<Configuration, ApiError> {
    let sql = if write {
        "SELECT value FROM workspace_settings WHERE key='channel_sources' FOR UPDATE"
    } else {
        "SELECT value FROM workspace_settings WHERE key='channel_sources' FOR SHARE"
    };
    let value: sqlx::types::Json<Configuration> = sqlx::query_scalar(sql).fetch_one(conn).await?;
    Ok(value.0)
}

pub async fn persist(conn: &mut PgConnection, config: &Configuration) -> Result<(), ApiError> {
    sqlx::query(
        "UPDATE workspace_settings SET value=$1,updated_at=now() WHERE key='channel_sources'",
    )
    .bind(sqlx::types::Json(config))
    .execute(&mut *conn)
    .await?;
    let snapshots: Vec<_> = config.nodes.iter().map(snapshot).collect();
    sqlx::query("UPDATE applications a SET channel_source=n,updated_at=now() FROM jsonb_array_elements($1::jsonb) n WHERE a.channel_source->>'id'=n->>'id' AND a.channel_source IS DISTINCT FROM n")
        .bind(json!(snapshots)).execute(conn).await?;
    Ok(())
}

pub async fn referenced(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM applications WHERE (channel_source->'fullPath') @> $1::jsonb)",
    )
    .bind(json!([id]))
    .fetch_one(conn)
    .await
}

pub fn snapshot(node: &super::model::ChannelSource) -> Value {
    json!({"id":node.id,"name":node.name,"fullPath":node.full_path,"label":node.label})
}
