use serde_json::Value;
use sqlx::PgPool;
pub async fn read(pool: &PgPool) -> sqlx::Result<Value> {
    sqlx::query_scalar("SELECT value FROM workspace_settings WHERE key='offices'")
        .fetch_one(pool)
        .await
}
pub async fn save(pool: &PgPool, value: Value, expected: Value) -> sqlx::Result<bool> {
    Ok(sqlx::query(
        "UPDATE workspace_settings SET value=$1,updated_at=now() WHERE key='offices' AND value=$2",
    )
    .bind(value)
    .bind(expected)
    .execute(pool)
    .await?
    .rows_affected()
        == 1)
}

pub async fn exists(pool: &PgPool) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM workspace_settings WHERE key='offices')")
        .fetch_one(pool)
        .await
}
pub async fn initialize(pool: &PgPool, value: Value) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO workspace_settings(key,value) VALUES ('offices',$1) ON CONFLICT DO NOTHING",
    )
    .bind(value)
    .execute(pool)
    .await?;
    Ok(())
}
