use super::model::{
    Application, ApplicationInput, ApplicationListItem, ApplicationListRow, ApplicationQuery,
    JobPipeline, LockedApplication,
};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

// Keep the detail and list reader checks inside the projection query, so an
// access revocation cannot race a separate permission probe.
const VISIBLE: &str = "FROM applications a WHERE EXISTS (
    SELECT 1 FROM ats_application_readers r WHERE r.application_id=a.id AND r.subject_id=$1)";
const FIELDS: &str = "SELECT a.id,a.talent_id,a.job_id,a.stage,a.status,
    (extract(epoch FROM a.updated_at)*1000)::bigint AS updated_at";

pub(crate) async fn reference(
    pool: &PgPool,
    actor: crate::auth::UserId,
    id: Uuid,
) -> sqlx::Result<Option<super::model::Reference>> {
    sqlx::query_as(&format!("{FIELDS} {VISIBLE} AND a.id=$2"))
        .bind(actor)
        .bind(id)
        .fetch_optional(pool)
        .await
}

pub(crate) async fn reference_revision(
    conn: &mut PgConnection,
    actor: crate::auth::UserId,
    candidate: Uuid,
) -> sqlx::Result<(i64, String)> {
    // Count plus max(updated_at) would miss an equally sized change in the
    // visible subset. Fingerprint the ordered visible IDs and projected state.
    sqlx::query_as(&format!(
        "SELECT count(*),encode(sha256(convert_to(coalesce(string_agg(
           concat_ws(':',a.id,a.job_id,a.stage,a.status,extract(epoch FROM a.updated_at)),
           ',' ORDER BY a.updated_at DESC,a.id),''),'UTF8')),'hex')
        {VISIBLE} AND a.talent_id=$2"
    ))
    .bind(actor)
    .bind(candidate)
    .fetch_one(conn)
    .await
}

pub(crate) async fn references(
    conn: &mut PgConnection,
    actor: crate::auth::UserId,
    candidate: Uuid,
    range: std::ops::Range<usize>,
) -> sqlx::Result<Vec<super::model::Reference>> {
    sqlx::query_as(&format!(
        "{FIELDS} {VISIBLE} AND a.talent_id=$2 ORDER BY a.updated_at DESC,a.id LIMIT $3 OFFSET $4"
    ))
    .bind(actor)
    .bind(candidate)
    .bind(range.len() as i64)
    .bind(range.start as i64)
    .fetch_all(conn)
    .await
}

pub async fn list(
    pool: &PgPool,
    query: ApplicationQuery,
) -> sqlx::Result<Vec<ApplicationListItem>> {
    crate::telemetry::step("ats.db.application.list", async {
        sqlx::query_as::<_, ApplicationListRow>(
            "SELECT a.id, talent_id, t.name AS talent_name, job_id, j.title AS job_title, j.department,
        a.stage, a.status, a.archive_reasons, a.channel_source, (extract(epoch from a.updated_at)*1000)::bigint AS updated_at,
        jsonb_build_object('id',t.id,'name',t.name,'headline',t.headline,'company',t.company,'location',t.location,
          'experienceYears',(SELECT experience_years FROM talent_career(t.resume)),'availability',t.availability,'tags',t.tags,'resume',t.resume) AS candidate
        FROM applications a JOIN talents t ON t.id=a.talent_id JOIN jobs j ON j.id=a.job_id
        WHERE ($1::uuid IS NULL OR talent_id=$1) AND ($2::uuid IS NULL OR job_id=$2)
          AND ($3::text IS NULL OR a.stage=$3) AND ($6::text IS NULL OR a.status=$6)
          AND ($4 = '' OR strpos(lower(concat_ws(' ',t.name,j.title,t.location,t.resume::text,array_to_string(t.tags,' '))),lower($4)) > 0)
        AND ($5::text IS NULL OR EXISTS(SELECT 1 FROM ats_application_readers r WHERE r.application_id=a.id AND r.subject_id=$5))
        ORDER BY a.updated_at DESC, a.id",
        )
        .bind(query.talent_id)
        .bind(query.job_id)
        .bind(query.stage.map(|stage| stage.as_str()))
        .bind(query.q)
        .bind(query.actor_id)
        .bind(query.status.map(|status| status.as_str()))
        .fetch_all(pool)
        .await.map(|rows| rows.into_iter().map(|row| ApplicationListItem {summary: row.summary, candidate: crate::talent::summarize(row.candidate.0)}).collect())
    })
    .await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<Application>> {
    crate::telemetry::step("ats.db.application.get", async {
    sqlx::query_as("SELECT a.id, talent_id, t.name AS talent_name, job_id, j.title AS job_title, j.department,
        a.stage, a.status, a.archive_reasons, a.channel_source, (extract(epoch from a.updated_at)*1000)::bigint AS updated_at,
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
    channel_source: serde_json::Value,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar(
        "INSERT INTO applications (talent_id,job_id,channel_source) VALUES ($1,$2,$3)
        ON CONFLICT (talent_id,job_id) DO NOTHING RETURNING id",
    )
    .bind(input.talent_id)
    .bind(input.job_id)
    .bind(channel_source)
    .fetch_optional(conn)
    .await
}

pub async fn lock_stage(
    conn: &mut PgConnection,
    id: Uuid,
) -> sqlx::Result<Option<LockedApplication>> {
    sqlx::query_as("SELECT stage,status,archive_reasons,channel_source,(extract(epoch from updated_at)*1000)::bigint AS updated_at FROM applications WHERE id=$1 FOR UPDATE")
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

pub async fn pipeline(pool: &PgPool, query: ApplicationQuery) -> sqlx::Result<Vec<JobPipeline>> {
    sqlx::query_as("WITH visible AS (
        SELECT a.* FROM applications a JOIN jobs j ON j.id=a.job_id
        WHERE ($1::uuid IS NULL OR a.talent_id=$1) AND ($2::uuid IS NULL OR a.job_id=$2)
          AND ($3::text IS NULL OR EXISTS(SELECT 1 FROM ats_application_readers r WHERE r.application_id=a.id AND r.subject_id=$3))
        ) SELECT j.id AS job_id,j.title AS job_title,j.department,j.status AS job_status,
          count(a.id) FILTER(WHERE a.status='active') AS active,
          count(a.id) FILTER(WHERE a.status='archived') AS archived,
          jsonb_build_object(
            'screening',count(a.id) FILTER(WHERE a.status='active' AND a.stage='screening'),
            'assessment',count(a.id) FILTER(WHERE a.status='active' AND a.stage='assessment'),
            'interview',count(a.id) FILTER(WHERE a.status='active' AND a.stage='interview'),
            'offer',count(a.id) FILTER(WHERE a.status='active' AND a.stage='offer'),
            'hired',count(a.id) FILTER(WHERE a.status='active' AND a.stage='hired')) AS stages
        FROM jobs j LEFT JOIN visible a ON a.job_id=j.id
        WHERE ($2::uuid IS NULL OR j.id=$2) AND ($3::text IS NULL OR $3 IN (j.owner_id,j.hiring_manager_id)
          OR $3=ANY(j.collaborator_ids) OR EXISTS(SELECT 1 FROM visible v WHERE v.job_id=j.id))
        GROUP BY j.id ORDER BY (j.status='open') DESC,lower(j.title),j.id")
        .bind(query.talent_id).bind(query.job_id).bind(query.actor_id).fetch_all(pool).await
}
pub async fn update_status(
    conn: &mut PgConnection,
    id: Uuid,
    current: &LockedApplication,
    status: &str,
    reasons: &[String],
) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE applications SET status=$2,archive_reasons=$3,updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(status)
    .bind(reasons)
    .execute(&mut *conn)
    .await?;
    sqlx::query("INSERT INTO application_status_changes (application_id,from_status,to_status,archive_reasons) VALUES ($1,$2,$3,$4)")
        .bind(id).bind(&current.status).bind(status).bind(reasons).execute(conn).await?;
    Ok(())
}

pub async fn source_talent(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar("SELECT talent_id FROM applications WHERE id=$1 FOR KEY SHARE")
        .bind(id)
        .fetch_optional(conn)
        .await
}
pub async fn update_channel_source(
    conn: &mut PgConnection,
    id: Uuid,
    source: serde_json::Value,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE applications SET channel_source=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(source)
        .execute(conn)
        .await?;
    Ok(())
}

// Count the visible top-level cards, not interview feedback twice. The four
// counters share one database snapshot and never load full activity bodies.
pub async fn activity_counts(
    pool: &PgPool,
    id: Uuid,
) -> sqlx::Result<Option<super::model::ActivityCounts>> {
    sqlx::query_as("SELECT
      (SELECT count(*) FROM resume_evaluations WHERE application_id=a.id)+
      (SELECT count(*) FROM resume_evaluation_tasks WHERE application_id=a.id AND completed_at IS NULL AND withdrawn_at IS NULL) AS resume_evaluation,
      (SELECT count(*) FROM assessments WHERE application_id=a.id) AS test,
      (SELECT count(*) FROM interview_arrangements WHERE application_id=a.id) AS interview,
      (SELECT count(*) FROM offers WHERE application_id=a.id) AS offer
      FROM applications a WHERE a.id=$1").bind(id).fetch_optional(pool).await
}
