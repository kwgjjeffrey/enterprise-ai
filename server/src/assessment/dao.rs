use super::model::{Input, Record};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const FIELDS: &str = "id,application_id,title,notes,(extract(epoch FROM created_at)*1000)::bigint AS created_at,(extract(epoch FROM updated_at)*1000)::bigint AS updated_at,(extract(epoch FROM completed_at)*1000)::bigint AS completed_at,status,score";
pub async fn list(pool: &PgPool, app: Uuid) -> sqlx::Result<Vec<Record>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM assessments WHERE application_id=$1 ORDER BY created_at DESC,id"
    ))
    .bind(app)
    .fetch_all(pool)
    .await
}
pub async fn insert(conn: &mut PgConnection, app: Uuid, input: &Input) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("INSERT INTO assessments(application_id,title,notes,status,score,completed_at) VALUES($1,$2,$3,$4,$5,CASE WHEN $4 IN ('passed','failed') THEN now() END) RETURNING {FIELDS}"))
 .bind(app).bind(&input.title).bind(&input.notes).bind(&input.status).bind(input.score).fetch_one(conn).await
}
pub async fn update(
    conn: &mut PgConnection,
    app: Uuid,
    id: Uuid,
    input: &Input,
) -> sqlx::Result<Option<Record>> {
    // Notes and result corrections preserve the original completion time, including
    // unknown legacy times. Resetting to pending removes the current completion;
    // a later transition from pending records a new completion.
    sqlx::query_as(&format!("UPDATE assessments SET title=$3,notes=$4,status=$5,score=$6,completed_at=CASE WHEN $5='pending' THEN NULL WHEN status='pending' THEN now() ELSE completed_at END,updated_at=now() WHERE application_id=$1 AND id=$2 RETURNING {FIELDS}"))
 .bind(app).bind(id).bind(&input.title).bind(&input.notes).bind(&input.status).bind(input.score).fetch_optional(conn).await
}
