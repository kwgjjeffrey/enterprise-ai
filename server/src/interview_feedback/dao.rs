use super::model::{Input, Record};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const FIELDS: &str = "id,application_id,title,notes,(extract(epoch FROM created_at)*1000)::bigint AS created_at,(extract(epoch FROM updated_at)*1000)::bigint AS updated_at,arrangement_id,interviewer_id,interviewer,(extract(epoch FROM occurred_at)*1000)::bigint AS occurred_at,outcome";
pub async fn list(pool: &PgPool, app: Uuid) -> sqlx::Result<Vec<Record>> {
    sqlx::query_as(&format!("SELECT {FIELDS} FROM interview_feedback WHERE application_id=$1 ORDER BY created_at DESC,id")).bind(app).fetch_all(pool).await
}
pub async fn lock(conn: &mut PgConnection, app: Uuid, id: Uuid) -> sqlx::Result<Option<Record>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM interview_feedback WHERE application_id=$1 AND id=$2 FOR UPDATE"
    ))
    .bind(app)
    .bind(id)
    .fetch_optional(conn)
    .await
}
pub async fn insert(
    conn: &mut PgConnection,
    app: Uuid,
    arrangement: Uuid,
    input: &Input,
) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("INSERT INTO interview_feedback(application_id,arrangement_id,title,notes,interviewer_id,interviewer,occurred_at,outcome) VALUES($1,$2,$3,$4,$5,$6,to_timestamp($7::bigint::double precision/1000),$8) RETURNING {FIELDS}"))
 .bind(app).bind(arrangement).bind(&input.title).bind(&input.notes).bind(input.interviewer_id).bind(&input.interviewer).bind(input.occurred_at).bind(&input.outcome).fetch_one(conn).await
}
pub async fn update(
    conn: &mut PgConnection,
    app: Uuid,
    id: Uuid,
    input: &Input,
) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("UPDATE interview_feedback SET title=$3,notes=$4,interviewer_id=$5,interviewer=$6,occurred_at=to_timestamp($7::bigint::double precision/1000),outcome=$8,updated_at=now() WHERE application_id=$1 AND id=$2 RETURNING {FIELDS}"))
 .bind(app).bind(id).bind(&input.title).bind(&input.notes).bind(input.interviewer_id).bind(&input.interviewer).bind(input.occurred_at).bind(&input.outcome).fetch_one(conn).await
}
