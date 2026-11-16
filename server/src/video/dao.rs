use super::model::Room;
use sqlx::PgPool;
use uuid::Uuid;

pub async fn create(
    pool: &PgPool,
    application: Uuid,
    arrangement: Uuid,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar(
        "INSERT INTO interview_rooms(arrangement_id)
         SELECT id FROM interview_arrangements WHERE id=$1 AND application_id=$2
         AND mode='remote'
         AND status='scheduled'
         ON CONFLICT(arrangement_id) DO UPDATE SET arrangement_id=excluded.arrangement_id RETURNING id",
    )
    .bind(arrangement)
    .bind(application)
    .fetch_optional(pool)
    .await
}

pub async fn active(pool: &PgPool, room: Uuid) -> sqlx::Result<Option<Room>> {
    sqlx::query_as(
        "SELECT r.id,a.title,a.interviewer,
         (extract(epoch FROM a.scheduled_at)*1000)::bigint AS scheduled_at,
         (extract(epoch FROM a.ends_at)*1000)::bigint AS ends_at
         FROM interview_rooms r JOIN interview_arrangements a ON a.id=r.arrangement_id
         WHERE r.id=$1 AND a.mode='remote' AND a.status='scheduled'",
    )
    .bind(room)
    .fetch_optional(pool)
    .await
}
