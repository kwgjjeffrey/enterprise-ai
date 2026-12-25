use super::model::{Input, Record};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;
const FIELDS: &str = "id,application_id,title,notes,(extract(epoch FROM created_at)*1000)::bigint AS created_at,(extract(epoch FROM updated_at)*1000)::bigint AS updated_at,reviewer_id,reviewer,outcome,reasons";
pub async fn list(pool: &PgPool, app: Uuid) -> sqlx::Result<Vec<Record>> {
    sqlx::query_as(&format!("SELECT {FIELDS} FROM resume_evaluations WHERE application_id=$1 ORDER BY created_at DESC,id")).bind(app).fetch_all(pool).await
}
pub async fn insert(
    conn: &mut PgConnection,
    app: Uuid,
    input: &Input,
    reviewer: crate::auth::UserId,
    name: &str,
) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("INSERT INTO resume_evaluations(application_id,title,notes,reviewer_id,reviewer,outcome,reasons) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING {FIELDS}"))
 .bind(app).bind(&input.title).bind(&input.notes).bind(reviewer).bind(name).bind(&input.outcome).bind(&input.reasons).fetch_one(conn).await
}
pub async fn lock(conn: &mut PgConnection, app: Uuid, id: Uuid) -> sqlx::Result<Option<Record>> {
    sqlx::query_as(&format!(
        "SELECT {FIELDS} FROM resume_evaluations WHERE application_id=$1 AND id=$2 FOR UPDATE"
    ))
    .bind(app)
    .bind(id)
    .fetch_optional(conn)
    .await
}
pub async fn update(
    conn: &mut PgConnection,
    app: Uuid,
    id: Uuid,
    input: &Input,
) -> sqlx::Result<Record> {
    sqlx::query_as(&format!("UPDATE resume_evaluations SET title=$3,notes=$4,outcome=$5,reasons=$6,updated_at=now() WHERE application_id=$1 AND id=$2 RETURNING {FIELDS}"))
 .bind(app).bind(id).bind(&input.title).bind(&input.notes).bind(&input.outcome).bind(&input.reasons).fetch_one(conn).await
}

pub async fn tasks(
    pool: &PgPool,
    actor: crate::auth::UserId,
) -> sqlx::Result<Vec<super::model::EvaluationTask>> {
    sqlx::query_as("SELECT t.id,t.application_id,a.talent_id,p.name AS candidate,j.title AS job,u.display_name AS assignee,t.evaluation_id FROM resume_evaluation_tasks t JOIN applications a ON a.id=t.application_id JOIN talents p ON p.id=a.talent_id JOIN jobs j ON j.id=a.job_id JOIN auth_users u ON u.id=t.assignee_id WHERE t.assignee_id=$1 AND t.withdrawn_at IS NULL ORDER BY t.created_at DESC,t.id").bind(actor).fetch_all(pool).await
}
pub async fn evaluators(pool: &PgPool) -> sqlx::Result<Vec<super::model::Evaluator>> {
    sqlx::query_as("SELECT id,display_name,email FROM workspace_users ORDER BY display_name,email")
        .fetch_all(pool)
        .await
}
pub async fn assign_task(
    conn: &mut PgConnection,
    actor: crate::auth::UserId,
    application: Uuid,
    assignee: crate::auth::UserId,
) -> sqlx::Result<Uuid> {
    sqlx::query_scalar("INSERT INTO resume_evaluation_tasks(application_id,assignee_id,assigned_by) VALUES($1,$2,$3) ON CONFLICT (application_id,assignee_id) WHERE completed_at IS NULL AND withdrawn_at IS NULL DO UPDATE SET assignee_id=excluded.assignee_id RETURNING id")
        .bind(application).bind(assignee).bind(actor).fetch_one(conn).await
}
pub async fn lock_task(
    conn: &mut PgConnection,
    actor: crate::auth::UserId,
    id: Uuid,
) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar("SELECT application_id FROM resume_evaluation_tasks WHERE id=$1 AND assignee_id=$2 AND completed_at IS NULL AND withdrawn_at IS NULL FOR UPDATE").bind(id).bind(actor).fetch_optional(conn).await
}
pub async fn finish_task(conn: &mut PgConnection, id: Uuid, activity: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE resume_evaluation_tasks SET evaluation_id=$2,completed_at=now() WHERE id=$1",
    )
    .bind(id)
    .bind(activity)
    .execute(conn)
    .await?;
    Ok(())
}
pub async fn pending_evaluations(
    pool: &PgPool,
    app_id: Uuid,
) -> sqlx::Result<Vec<super::model::PendingEvaluation>> {
    sqlx::query_as("SELECT t.id,t.assignee_id,t.assigned_by AS assigned_by_id,u.display_name AS assignee,assigner.display_name AS assigned_by,(extract(epoch FROM t.created_at)*1000)::bigint AS created_at FROM resume_evaluation_tasks t JOIN auth_users u ON u.id=t.assignee_id JOIN auth_users assigner ON assigner.id=t.assigned_by WHERE t.application_id=$1 AND t.completed_at IS NULL AND t.withdrawn_at IS NULL ORDER BY t.created_at DESC,t.id")
        .bind(app_id).fetch_all(pool).await
}

pub async fn lock_managed_evaluation(
    conn: &mut PgConnection,
    id: Uuid,
) -> sqlx::Result<Option<super::model::ManagedEvaluation>> {
    sqlx::query_as("SELECT assignee_id,assigned_by FROM resume_evaluation_tasks WHERE id=$1 AND completed_at IS NULL AND withdrawn_at IS NULL FOR UPDATE")
        .bind(id).fetch_optional(conn).await
}
pub async fn change_evaluator(
    conn: &mut PgConnection,
    id: Uuid,
    assignee: crate::auth::UserId,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE resume_evaluation_tasks SET assignee_id=$2,updated_at=now() WHERE id=$1")
        .bind(id)
        .bind(assignee)
        .execute(conn)
        .await?;
    Ok(())
}
pub async fn withdraw_evaluation(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE resume_evaluation_tasks SET withdrawn_at=now(),updated_at=now() WHERE id=$1",
    )
    .bind(id)
    .execute(conn)
    .await?;
    Ok(())
}

pub use crate::application::dao::{exists as application_exists, lock as lock_application};

pub async fn reviewer_name(pool: &PgPool, actor: crate::auth::UserId) -> sqlx::Result<String> {
    sqlx::query_scalar("SELECT display_name FROM workspace_users WHERE id=$1")
        .bind(actor)
        .fetch_one(pool)
        .await
}
