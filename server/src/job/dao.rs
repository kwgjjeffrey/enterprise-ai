use super::model::{Job, JobInput, JobQuery, JobSummary};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

pub(crate) async fn reference(
    pool: &PgPool,
    actor: crate::auth::UserId,
    id: Uuid,
) -> sqlx::Result<Option<serde_json::Value>> {
    sqlx::query_scalar(
        "SELECT jsonb_build_object(
        'title',left(title,180),'department',left(department,180),'status',status,
        'location',left(location,120),'employmentType',left(employment_type,80))
        FROM jobs WHERE id=$1 AND ($2 IN (owner_id,hiring_manager_id) OR $2=ANY(collaborator_ids))",
    )
    .bind(id)
    .bind(actor)
    .fetch_optional(pool)
    .await
}

pub async fn list(pool: &PgPool, query: JobQuery) -> sqlx::Result<Vec<JobSummary>> {
    crate::telemetry::step("ats.db.job.list", async {
    let mut sql = sqlx::QueryBuilder::new(
        "SELECT jobs.*, (department_ref->>'id')::uuid AS department_id FROM jobs
         WHERE ($1 = '' OR strpos(lower(concat_ws(' ', title, department, location)), lower($1)) > 0)
           AND ($2::text IS NULL OR status = $2)
           AND ($3::text IS NULL OR $3 IN (owner_id,hiring_manager_id) OR $3=ANY(collaborator_ids))
         ");
    // Keep containment as a concrete predicate when selected: the GIN expression
    // remains eligible even for generic prepared plans (no optional-OR filter).
    if query.department_id.is_some() {
        sql.push(" AND (department_ref->'fullPath') @> $4::jsonb");
    }
    sql.push(" ORDER BY created_at DESC, id");
    let mut statement=sql.build_query_as().bind(query.q).bind(query.status.map(|status| status.as_str())).bind(query.actor_id);
    if let Some(id)=query.department_id { statement=statement.bind(serde_json::json!([id])); }
    statement.fetch_all(pool).await

    }).await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<Job>> {
    sqlx::query_as(
        "SELECT jobs.*, (department_ref->>'id')::uuid AS department_id FROM jobs WHERE id = $1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
}

pub async fn create(
    conn: &mut PgConnection,
    input: JobInput,
    department_ref: Option<serde_json::Value>,
) -> sqlx::Result<Job> {
    sqlx::query_as("INSERT INTO jobs (title, department, location, employment_type, description, requirements, status,owner_id,hiring_manager_id,collaborator_ids,resume_evaluator_ids,interviewer_ids,department_ref)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *, (department_ref->>'id')::uuid AS department_id")
        .bind(input.title).bind(input.department.unwrap_or_default()).bind(input.location).bind(input.employment_type)
        .bind(input.description).bind(input.requirements).bind(input.status.as_str()).bind(input.owner_id).bind(input.hiring_manager_id).bind(input.collaborator_ids).bind(input.resume_evaluator_ids).bind(input.interviewer_ids).bind(department_ref).fetch_one(conn).await
}

pub async fn update(
    conn: &mut PgConnection,
    id: Uuid,
    input: JobInput,
    department_ref: Option<serde_json::Value>,
) -> sqlx::Result<Option<Job>> {
    sqlx::query_as(
        "UPDATE jobs SET title=$2, department=$3, location=$4, employment_type=$5,
        description=$6, requirements=$7, status=$8, owner_id=$9,hiring_manager_id=$10,collaborator_ids=$11,resume_evaluator_ids=$12,interviewer_ids=$13, department_ref=$14, updated_at=now() WHERE id=$1 RETURNING *, (department_ref->>'id')::uuid AS department_id",
    )
    .bind(id)
    .bind(input.title)
    .bind(input.department.unwrap_or_default())
    .bind(input.location)
    .bind(input.employment_type)
    .bind(input.description)
    .bind(input.requirements)
    .bind(input.status.as_str())
    .bind(input.owner_id).bind(input.hiring_manager_id).bind(input.collaborator_ids).bind(input.resume_evaluator_ids).bind(input.interviewer_ids)
    .bind(department_ref)
    .fetch_optional(conn)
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
    interviewer: crate::auth::UserId,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE jobs SET interviewer_ids=CASE WHEN $2=ANY(interviewer_ids) THEN interviewer_ids ELSE array_append(interviewer_ids,$2) END,updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)").bind(app).bind(interviewer).execute(conn).await?;
    Ok(())
}
pub async fn add_evaluator_defaults(
    conn: &mut sqlx::PgConnection,
    app: Uuid,
    evaluators: &[crate::auth::UserId],
) -> sqlx::Result<()> {
    sqlx::query("UPDATE jobs SET resume_evaluator_ids=resume_evaluator_ids || ARRAY(SELECT x FROM unnest($2::text[]) x WHERE NOT x=ANY(resume_evaluator_ids)),updated_at=now() WHERE id=(SELECT job_id FROM applications WHERE id=$1)").bind(app).bind(evaluators).execute(conn).await?;
    Ok(())
}
pub async fn add_task_evaluator_default(
    conn: &mut sqlx::PgConnection,
    task: Uuid,
    evaluator: crate::auth::UserId,
) -> sqlx::Result<()> {
    sqlx::query("UPDATE jobs SET resume_evaluator_ids=CASE WHEN $2=ANY(resume_evaluator_ids) THEN resume_evaluator_ids ELSE array_append(resume_evaluator_ids,$2) END,updated_at=now() WHERE id=(SELECT a.job_id FROM applications a JOIN resume_evaluation_tasks t ON t.application_id=a.id WHERE t.id=$1)").bind(task).bind(evaluator).execute(conn).await?;
    Ok(())
}
