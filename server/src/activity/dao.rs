use super::model::{Activity, ActivityInput};
use sqlx::{PgConnection, PgPool, types::Json};
use uuid::Uuid;

const FIELDS: &str = "id, application_id, title, notes, arrangement_id, details,
    (extract(epoch from created_at)*1000)::bigint AS created_at";

pub async fn application_exists(pool: &PgPool, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM applications WHERE id=$1)")
        .bind(id)
        .fetch_one(pool)
        .await
}

pub async fn lock_application(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    Ok(
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM applications WHERE id=$1 FOR KEY SHARE")
            .bind(id)
            .fetch_optional(conn)
            .await?
            .is_some(),
    )
}

pub async fn list(pool: &PgPool, app_id: Uuid) -> sqlx::Result<Vec<Activity>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM activities WHERE application_id=$1 ORDER BY created_at DESC, id"
    ))
    .bind(app_id)
    .fetch_all(pool)
    .await
}

pub async fn lock(
    conn: &mut PgConnection,
    app_id: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<Activity>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM activities WHERE application_id=$1 AND id=$2 FOR UPDATE"
    ))
    .bind(app_id)
    .bind(id)
    .fetch_optional(conn)
    .await
}

pub async fn insert(
    conn: &mut PgConnection,
    app_id: Uuid,
    input: ActivityInput,
) -> sqlx::Result<Activity> {
    sqlx::query_as(&format!(
        "INSERT INTO activities (application_id,title,notes,details,arrangement_id)
        VALUES ($1,$2,$3,$4,$5) RETURNING {FIELDS}"
    ))
    .bind(app_id)
    .bind(input.title)
    .bind(input.notes)
    .bind(Json(input.details))
    .bind(input.arrangement_id)
    .fetch_one(conn)
    .await
}

pub async fn update(
    conn: &mut PgConnection,
    id: Uuid,
    input: ActivityInput,
) -> sqlx::Result<Activity> {
    sqlx::query_as(&format!("UPDATE activities SET title=$2,notes=$3,details=$4,updated_at=now() WHERE id=$1 RETURNING {FIELDS}"))
        .bind(id).bind(input.title).bind(input.notes).bind(Json(input.details)).fetch_one(conn).await
}

pub async fn seed(pool: &PgPool) -> sqlx::Result<()> {
    sqlx::raw_sql(include_str!("seed.sql"))
        .execute(pool)
        .await?;
    Ok(())
}
