use super::model::{Input, Record};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const FIELDS: &str = "id,application_id,title,notes,(extract(epoch FROM created_at)*1000)::bigint AS created_at,(extract(epoch FROM updated_at)*1000)::bigint AS updated_at,status,terms";
pub async fn list(pool: &PgPool, app: Uuid) -> sqlx::Result<Vec<Record>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM offers WHERE application_id=$1 ORDER BY created_at DESC,id"
    ))
    .bind(app)
    .fetch_all(pool)
    .await
}
pub async fn insert(conn: &mut PgConnection, app: Uuid, input: &Input) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("INSERT INTO offers(application_id,title,notes,status,terms) VALUES($1,$2,$3,$4,$5) RETURNING {FIELDS}"))
 .bind(app).bind(&input.title).bind(&input.notes).bind(&input.status).bind(&input.terms).fetch_one(conn).await
}
pub async fn update(
    conn: &mut PgConnection,
    app: Uuid,
    id: Uuid,
    input: &Input,
) -> sqlx::Result<Option<Record>> {
    sqlx::query_as(&format!("UPDATE offers SET title=$3,notes=$4,status=$5,terms=$6,updated_at=now() WHERE application_id=$1 AND id=$2 RETURNING {FIELDS}"))
 .bind(app).bind(id).bind(&input.title).bind(&input.notes).bind(&input.status).bind(&input.terms).fetch_optional(conn).await
}
