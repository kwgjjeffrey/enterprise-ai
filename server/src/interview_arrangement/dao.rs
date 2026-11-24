use super::model::{Input, Record, Task};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const FIELDS: &str = "id,application_id,title,notes,(extract(epoch FROM created_at)*1000)::bigint AS created_at,(extract(epoch FROM updated_at)*1000)::bigint AS updated_at,interviewer_id,interviewer,(extract(epoch FROM scheduled_at)*1000)::bigint AS scheduled_at,(extract(epoch FROM ends_at)*1000)::bigint AS ends_at,location,status,mode,time_zone,building,floor,meeting_room,minutes,arranged_by";
pub async fn list(pool: &PgPool, app: Uuid) -> sqlx::Result<Vec<Record>> {
    sqlx::query_as(&format!("SELECT {FIELDS} FROM interview_arrangements WHERE application_id=$1 ORDER BY created_at DESC,id")).bind(app).fetch_all(pool).await
}
pub async fn lock(conn: &mut PgConnection, app: Uuid, id: Uuid) -> sqlx::Result<Option<Record>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM interview_arrangements WHERE application_id=$1 AND id=$2 FOR UPDATE"
    ))
    .bind(app)
    .bind(id)
    .fetch_optional(conn)
    .await
}
pub async fn insert(
    conn: &mut PgConnection,
    app: Uuid,
    input: &Input,
    actor: Option<crate::auth::UserId>,
) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("INSERT INTO interview_arrangements(application_id,title,notes,interviewer_id,interviewer,scheduled_at,ends_at,location,status,mode,time_zone,building,floor,meeting_room,minutes,arranged_by)
 VALUES($1,$2,$3,$4,$5,to_timestamp($6::bigint::double precision/1000),to_timestamp($7::bigint::double precision/1000),$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING {FIELDS}"))
 .bind(app).bind(&input.title).bind(&input.notes).bind(input.interviewer_id).bind(&input.interviewer).bind(input.scheduled_at).bind(input.ends_at)
 .bind(&input.location).bind(&input.status).bind(&input.mode).bind(&input.time_zone).bind(&input.building).bind(&input.floor).bind(&input.meeting_room).bind(&input.minutes).bind(actor).fetch_one(conn).await
}
pub async fn update(
    conn: &mut PgConnection,
    app: Uuid,
    id: Uuid,
    input: &Input,
) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("UPDATE interview_arrangements SET title=$3,notes=$4,interviewer_id=$5,interviewer=$6,scheduled_at=to_timestamp($7::bigint::double precision/1000),ends_at=to_timestamp($8::bigint::double precision/1000),location=$9,status=$10,mode=$11,time_zone=$12,building=$13,floor=$14,meeting_room=$15,updated_at=now() WHERE application_id=$1 AND id=$2 RETURNING {FIELDS}"))
 .bind(app).bind(id).bind(&input.title).bind(&input.notes).bind(input.interviewer_id).bind(&input.interviewer).bind(input.scheduled_at).bind(input.ends_at)
 .bind(&input.location).bind(&input.status).bind(&input.mode).bind(&input.time_zone).bind(&input.building).bind(&input.floor).bind(&input.meeting_room).fetch_one(conn).await
}
pub async fn complete(conn: &mut PgConnection, app: Uuid, id: Uuid) -> sqlx::Result<()> {
    sqlx::query("UPDATE interview_arrangements SET status='completed',updated_at=now() WHERE application_id=$1 AND id=$2").bind(app).bind(id).execute(conn).await?;
    Ok(())
}
pub async fn save_minutes(
    conn: &mut PgConnection,
    app: Uuid,
    id: Uuid,
    minutes: &str,
) -> sqlx::Result<bool> {
    Ok(sqlx::query("UPDATE interview_arrangements SET minutes=$3,updated_at=now() WHERE application_id=$1 AND id=$2").bind(app).bind(id).bind(minutes).execute(conn).await?.rows_affected()==1)
}
pub async fn tasks(pool: &PgPool, actor: crate::auth::UserId) -> sqlx::Result<Vec<Task>> {
    sqlx::query_as("SELECT i.id,i.application_id,a.talent_id,p.name AS candidate,j.title AS job,u.display_name AS assignee,f.id AS feedback_id,
 (extract(epoch FROM i.scheduled_at)*1000)::bigint AS scheduled_at,(extract(epoch FROM i.ends_at)*1000)::bigint AS ends_at,i.time_zone,i.mode
 FROM interview_arrangements i JOIN applications a ON a.id=i.application_id JOIN talents p ON p.id=a.talent_id JOIN jobs j ON j.id=a.job_id
 JOIN auth_users u ON u.id=i.interviewer_id LEFT JOIN interview_feedback f ON f.arrangement_id=i.id
 WHERE i.interviewer_id=$1 AND i.status IN ('scheduled','completed') ORDER BY i.scheduled_at,i.id").bind(actor).fetch_all(pool).await
}
