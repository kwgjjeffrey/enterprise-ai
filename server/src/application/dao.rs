use super::model::{Application, ApplicationInput, ApplicationQuery, ApplicationSummary};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub async fn list(pool: &PgPool, query: ApplicationQuery) -> sqlx::Result<Vec<ApplicationSummary>> {
    crate::telemetry::step("ats.db.application.list", async {
        sqlx::query_as(
            "SELECT a.id, talent_id, t.name AS talent_name, job_id, j.title AS job_title,
        stage, (extract(epoch from a.updated_at)*1000)::bigint AS updated_at
        FROM applications a JOIN talents t ON t.id=a.talent_id JOIN jobs j ON j.id=a.job_id
        WHERE ($1::uuid IS NULL OR talent_id=$1) AND ($2::uuid IS NULL OR job_id=$2)
          AND ($3::text IS NULL OR stage=$3)
          AND ($4 = '' OR strpos(lower(concat_ws(' ',t.name,j.title)),lower($4)) > 0)
        AND ($5::uuid IS NULL OR $5 IN (j.owner_id,j.hiring_manager_id) OR $5=ANY(j.collaborator_ids)
          OR EXISTS(SELECT 1 FROM resume_evaluation_tasks task WHERE task.application_id=a.id AND task.assignee_id=$5 AND task.withdrawn_at IS NULL)
          OR EXISTS(SELECT 1 FROM interview_arrangements task WHERE task.application_id=a.id AND task.status<>'cancelled' AND task.interviewer_id=$5))
        ORDER BY a.updated_at DESC, a.id",
        )
        .bind(query.talent_id)
        .bind(query.job_id)
        .bind(query.stage.map(|stage| stage.as_str()))
        .bind(query.q)
        .bind(query.actor_id)
        .fetch_all(pool)
        .await
    })
    .await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<Application>> {
    crate::telemetry::step("ats.db.application.get", async {
    sqlx::query_as("SELECT a.id, talent_id, t.name AS talent_name, job_id, j.title AS job_title,
        stage, (extract(epoch from a.updated_at)*1000)::bigint AS updated_at,
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', h.id, 'fromStage', h.from_stage, 'toStage', h.to_stage,
        'changedAt', (extract(epoch from h.changed_at)*1000)::bigint) ORDER BY h.id DESC)
        FROM application_stage_changes h WHERE h.application_id=a.id), '[]'::jsonb) AS stage_history
        FROM applications a JOIN talents t ON t.id=a.talent_id JOIN jobs j ON j.id=a.job_id WHERE a.id=$1")
        .bind(id).fetch_optional(pool).await

    }).await
}

pub async fn job_status(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar("SELECT status FROM jobs WHERE id=$1 FOR SHARE")
        .bind(id)
        .fetch_optional(conn)
        .await
}

pub async fn talent_exists(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    Ok(
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM talents WHERE id=$1 FOR KEY SHARE")
            .bind(id)
            .fetch_optional(conn)
            .await?
            .is_some(),
    )
}

pub async fn create(
    conn: &mut PgConnection,
    input: ApplicationInput,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar(
        "INSERT INTO applications (talent_id,job_id) VALUES ($1,$2)
        ON CONFLICT (talent_id,job_id) DO NOTHING RETURNING id",
    )
    .bind(input.talent_id)
    .bind(input.job_id)
    .fetch_optional(conn)
    .await
}

pub async fn lock_stage(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<String>> {
    sqlx::query_scalar("SELECT stage FROM applications WHERE id=$1 FOR UPDATE")
        .bind(id)
        .fetch_optional(conn)
        .await
}

pub async fn update_stage(conn: &mut PgConnection, id: Uuid, stage: &str) -> sqlx::Result<()> {
    sqlx::query("UPDATE applications SET stage=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(stage)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn record_stage(
    conn: &mut PgConnection,
    id: Uuid,
    from: Option<&str>,
    to: &str,
) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO application_stage_changes (application_id,from_stage,to_stage) VALUES ($1,$2,$3)")
        .bind(id).bind(from).bind(to).execute(conn).await?;
    Ok(())
}

pub async fn seed(pool: &PgPool) -> sqlx::Result<()> {
    sqlx::raw_sql(include_str!("seed.sql"))
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn exists(pool: &PgPool, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM applications WHERE id=$1)")
        .bind(id)
        .fetch_one(pool)
        .await
}
pub async fn lock(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<bool> {
    Ok(
        sqlx::query_scalar::<_, Uuid>("SELECT id FROM applications WHERE id=$1 FOR KEY SHARE")
            .bind(id)
            .fetch_optional(conn)
            .await?
            .is_some(),
    )
}
