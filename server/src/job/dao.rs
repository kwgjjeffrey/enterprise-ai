use super::model::{Job, JobInput, JobQuery, JobSummary};
use sqlx::PgPool;
use uuid::Uuid;

pub async fn list(pool: &PgPool, query: JobQuery) -> sqlx::Result<Vec<JobSummary>> {
    crate::telemetry::step("ats.db.job.list", async {
    sqlx::query_as(
        "SELECT * FROM jobs
         WHERE ($1 = '' OR strpos(lower(concat_ws(' ', title, department, location)), lower($1)) > 0)
           AND ($2::text IS NULL OR status = $2)
           AND ($3::uuid IS NULL OR $3 IN (owner_id,hiring_manager_id) OR $3=ANY(collaborator_ids))
         ORDER BY created_at DESC, id",
    ).bind(query.q).bind(query.status.map(|status| status.as_str())).bind(query.actor_id).fetch_all(pool).await

    }).await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<Job>> {
    sqlx::query_as("SELECT * FROM jobs WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await
}

pub async fn create(pool: &PgPool, input: JobInput) -> sqlx::Result<Job> {
    sqlx::query_as("INSERT INTO jobs (title, department, location, employment_type, description, requirements, status,owner_id,hiring_manager_id,collaborator_ids,resume_evaluator_ids,interviewer_ids)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *")
        .bind(input.title).bind(input.department).bind(input.location).bind(input.employment_type)
        .bind(input.description).bind(input.requirements).bind(input.status.as_str()).bind(input.owner_id).bind(input.hiring_manager_id).bind(input.collaborator_ids).bind(input.resume_evaluator_ids).bind(input.interviewer_ids).fetch_one(pool).await
}

pub async fn update(pool: &PgPool, id: Uuid, input: JobInput) -> sqlx::Result<Option<Job>> {
    sqlx::query_as(
        "UPDATE jobs SET title=$2, department=$3, location=$4, employment_type=$5,
        description=$6, requirements=$7, status=$8, owner_id=$9,hiring_manager_id=$10,collaborator_ids=$11,resume_evaluator_ids=$12,interviewer_ids=$13, updated_at=now() WHERE id=$1 RETURNING *",
    )
    .bind(id)
    .bind(input.title)
    .bind(input.department)
    .bind(input.location)
    .bind(input.employment_type)
    .bind(input.description)
    .bind(input.requirements)
    .bind(input.status.as_str())
    .bind(input.owner_id).bind(input.hiring_manager_id).bind(input.collaborator_ids).bind(input.resume_evaluator_ids).bind(input.interviewer_ids)
    .fetch_optional(pool)
    .await
}

pub async fn seed(pool: &PgPool) -> sqlx::Result<()> {
    sqlx::raw_sql(include_str!("seed.sql"))
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn application_people(
    pool: &PgPool,
    id: Uuid,
) -> sqlx::Result<Option<serde_json::Value>> {
    sqlx::query_scalar("SELECT jsonb_build_object('jobId',j.id,'resumeEvaluatorIds',j.resume_evaluator_ids,'interviewerIds',j.interviewer_ids) FROM jobs j JOIN applications a ON a.job_id=j.id WHERE a.id=$1").bind(id).fetch_optional(pool).await
}

pub async fn add_interviewer_default(
    conn: &mut sqlx::PgConnection,
    app: Uuid,
    interviewer: Uuid,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE jobs SET interviewer_ids=CASE WHEN $2=ANY(interviewer_ids) THEN interviewer_ids ELSE array_append(interviewer_ids,$2) END,updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)").bind(app).bind(interviewer).execute(conn).await?;
    Ok(())
}
pub async fn add_evaluator_defaults(
    conn: &mut sqlx::PgConnection,
    app: Uuid,
    evaluators: &[Uuid],
) -> sqlx::Result<()> {
    sqlx::query("UPDATE jobs SET resume_evaluator_ids=resume_evaluator_ids || ARRAY(SELECT x FROM unnest($2::uuid[]) x WHERE NOT x=ANY(resume_evaluator_ids)),updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)").bind(app).bind(evaluators).execute(conn).await?;
    Ok(())
}
pub async fn add_task_evaluator_default(
    conn: &mut sqlx::PgConnection,
    task: Uuid,
    evaluator: Uuid,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE jobs SET resume_evaluator_ids=CASE WHEN $2=ANY(resume_evaluator_ids) THEN resume_evaluator_ids ELSE array_append(resume_evaluator_ids,$2) END,updated_at=now() WHERE id=(SELECT a.job_id FROM applications a JOIN resume_evaluation_tasks t ON t.application_id=a.id WHERE t.id=$1)").bind(task).bind(evaluator).execute(conn).await?;
    Ok(())
}
