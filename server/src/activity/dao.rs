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

pub async fn tasks(pool: &PgPool, actor: Uuid) -> sqlx::Result<Vec<super::model::EvaluationTask>> {
    sqlx::query_as("SELECT t.id,t.application_id,a.talent_id,p.name AS candidate,j.title AS job,u.display_name AS assignee,t.activity_id FROM evaluation_tasks t JOIN applications a ON a.id=t.application_id JOIN talents p ON p.id=a.talent_id JOIN jobs j ON j.id=a.job_id JOIN auth_users u ON u.id=t.assignee_id WHERE t.assignee_id=$1 AND t.withdrawn_at IS NULL ORDER BY t.created_at DESC,t.id").bind(actor).fetch_all(pool).await
}
pub async fn evaluators(pool: &PgPool) -> sqlx::Result<Vec<super::model::Evaluator>> {
    sqlx::query_as("SELECT id,display_name,email FROM auth_users ORDER BY display_name,email")
        .fetch_all(pool)
        .await
}
pub async fn assign_task(
    conn: &mut PgConnection,
    actor: Uuid,
    application: Uuid,
    assignee: Uuid,
) -> sqlx::Result<Uuid> {
    sqlx::query_scalar("INSERT INTO evaluation_tasks(application_id,assignee_id,assigned_by) VALUES($1,$2,$3) ON CONFLICT (application_id,assignee_id) WHERE completed_at IS NULL AND withdrawn_at IS NULL DO UPDATE SET assignee_id=excluded.assignee_id RETURNING id")
        .bind(application).bind(assignee).bind(actor).fetch_one(conn).await
}
pub async fn lock_task(
    conn: &mut PgConnection,
    actor: Uuid,
    id: Uuid,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar("SELECT application_id FROM evaluation_tasks WHERE id=$1 AND assignee_id=$2 AND completed_at IS NULL AND withdrawn_at IS NULL FOR UPDATE").bind(id).bind(actor).fetch_optional(conn).await
}
pub async fn finish_task(conn: &mut PgConnection, id: Uuid, activity: Uuid) -> sqlx::Result<()> {
    sqlx::query("UPDATE evaluation_tasks SET activity_id=$2,completed_at=now() WHERE id=$1")
        .bind(id)
        .bind(activity)
        .execute(conn)
        .await?;
    Ok(())
}
pub async fn reviewer_name(pool: &PgPool, id: Uuid) -> sqlx::Result<String> {
    sqlx::query_scalar("SELECT display_name FROM auth_users WHERE id=$1")
        .bind(id)
        .fetch_one(pool)
        .await
}

pub async fn pending_evaluations(
    pool: &PgPool,
    app_id: Uuid,
) -> sqlx::Result<Vec<super::model::PendingEvaluation>> {
    sqlx::query_as("SELECT t.id,t.assignee_id,t.assigned_by AS assigned_by_id,u.display_name AS assignee,assigner.display_name AS assigned_by,(extract(epoch FROM t.created_at)*1000)::bigint AS created_at FROM evaluation_tasks t JOIN auth_users u ON u.id=t.assignee_id JOIN auth_users assigner ON assigner.id=t.assigned_by WHERE t.application_id=$1 AND t.completed_at IS NULL AND t.withdrawn_at IS NULL ORDER BY t.created_at DESC,t.id")
        .bind(app_id).fetch_all(pool).await
}

pub async fn lock_managed_evaluation(
    conn: &mut PgConnection,
    id: Uuid,
) -> sqlx::Result<Option<super::model::ManagedEvaluation>> {
    sqlx::query_as("SELECT assignee_id,assigned_by FROM evaluation_tasks WHERE id=$1 AND completed_at IS NULL AND withdrawn_at IS NULL FOR UPDATE")
        .bind(id).fetch_optional(conn).await
}
pub async fn change_evaluator(
    conn: &mut PgConnection,
    id: Uuid,
    assignee: Uuid,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE evaluation_tasks SET assignee_id=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(assignee)
        .execute(conn)
        .await?;
    Ok(())
}
pub async fn withdraw_evaluation(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<()> {
    sqlx::query("UPDATE evaluation_tasks SET withdrawn_at=now(),updated_at=now() WHERE id=$1")
        .bind(id)
        .execute(conn)
        .await?;
    Ok(())
}

pub async fn save_minutes(
    pool: &PgPool,
    app_id: Uuid,
    id: Uuid,
    minutes: &str,
) -> sqlx::Result<bool> {
    Ok(sqlx::query("UPDATE activities SET details = jsonb_set(details, '{minutes}', to_jsonb($3::text)), updated_at = now() WHERE id = $1 AND application_id = $2 AND details->>'kind' = 'interview_arrangement'")
        .bind(id).bind(app_id).bind(minutes).execute(pool).await?.rows_affected() == 1)
}

pub async fn interview_tasks(
    pool: &PgPool,
    actor: Uuid,
) -> sqlx::Result<Vec<super::model::InterviewTask>> {
    sqlx::query_as("SELECT i.id,i.application_id,a.talent_id,p.name AS candidate,j.title AS job,u.display_name AS assignee,
        f.id AS activity_id,(i.details->>'scheduledAt')::bigint AS scheduled_at,(i.details->>'endsAt')::bigint AS ends_at,
        COALESCE(i.details->>'timeZone','') AS time_zone,COALESCE(i.details->>'mode','') AS mode
        FROM activities i JOIN applications a ON a.id=i.application_id JOIN talents p ON p.id=a.talent_id JOIN jobs j ON j.id=a.job_id
        JOIN auth_users u ON u.id=$1 LEFT JOIN activities f ON f.arrangement_id=i.id AND f.details->>'kind'='interview'
        WHERE i.details->>'kind'='interview_arrangement' AND i.details->>'status' IN ('scheduled','completed')
        AND (i.details->>'interviewerId'=u.id::text OR (i.details->>'interviewerId' IS NULL AND i.details->>'interviewer'=u.display_name
          AND (SELECT count(*) FROM auth_users namesake WHERE namesake.display_name=u.display_name)=1))
        ORDER BY (i.details->>'scheduledAt')::bigint,i.id").bind(actor).fetch_all(pool).await
}
