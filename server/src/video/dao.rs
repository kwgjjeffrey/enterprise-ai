use super::model::Room;
use sqlx::PgPool;
use uuid::Uuid;

pub async fn create(
    pool: &PgPool,
    application: Uuid,
    activity: Uuid,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar(
        "INSERT INTO interview_rooms(activity_id)
         SELECT id FROM activities WHERE id=$1 AND application_id=$2
         AND details->>'kind'='interview_arrangement' AND details->>'mode'='remote'
         AND details->>'status'='scheduled'
         ON CONFLICT(activity_id) DO UPDATE SET activity_id=excluded.activity_id RETURNING id",
    )
    .bind(activity)
    .bind(application)
    .fetch_optional(pool)
    .await
}

pub async fn active(pool: &PgPool, room: Uuid) -> sqlx::Result<Option<Room>> {
    sqlx::query_as(
        "SELECT r.id,a.title,a.details->>'interviewer' AS interviewer,
         (a.details->>'scheduledAt')::bigint AS scheduled_at,
         (a.details->>'endsAt')::bigint AS ends_at
         FROM interview_rooms r JOIN activities a ON a.id=r.activity_id
         WHERE r.id=$1 AND a.details->>'kind'='interview_arrangement'
         AND a.details->>'mode'='remote' AND a.details->>'status'='scheduled'",
    )
    .bind(room)
    .fetch_optional(pool)
    .await
}
