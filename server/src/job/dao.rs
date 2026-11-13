use super::model::{Job, JobInput, JobQuery, JobSummary};
use sqlx::PgPool;
use uuid::Uuid;

pub async fn list(pool: &PgPool, query: JobQuery) -> sqlx::Result<Vec<JobSummary>> {
    crate::telemetry::step("ats.db.job.list", async {
    sqlx::query_as(
        "SELECT id, title, department, location, employment_type, status FROM jobs
         WHERE ($1 = '' OR strpos(lower(concat_ws(' ', title, department, location)), lower($1)) > 0)
           AND ($2::text IS NULL OR status = $2)
         ORDER BY created_at DESC, id",
    ).bind(query.q).bind(query.status.map(|status| status.as_str())).fetch_all(pool).await

    }).await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<Job>> {
    sqlx::query_as("SELECT * FROM jobs WHERE id = $1")
        .bind(id)
        .fetch_optional(pool)
        .await
}

pub async fn create(pool: &PgPool, input: JobInput) -> sqlx::Result<Job> {
    sqlx::query_as("INSERT INTO jobs (title, department, location, employment_type, description, requirements, status)
        VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING *")
        .bind(input.title).bind(input.department).bind(input.location).bind(input.employment_type)
        .bind(input.description).bind(input.requirements).bind(input.status.as_str()).fetch_one(pool).await
}

pub async fn update(pool: &PgPool, id: Uuid, input: JobInput) -> sqlx::Result<Option<Job>> {
    sqlx::query_as(
        "UPDATE jobs SET title=$2, department=$3, location=$4, employment_type=$5,
        description=$6, requirements=$7, status=$8, updated_at=now() WHERE id=$1 RETURNING *",
    )
    .bind(id)
    .bind(input.title)
    .bind(input.department)
    .bind(input.location)
    .bind(input.employment_type)
    .bind(input.description)
    .bind(input.requirements)
    .bind(input.status.as_str())
    .fetch_optional(pool)
    .await
}

pub async fn seed(pool: &PgPool) -> sqlx::Result<()> {
    sqlx::raw_sql(include_str!("seed.sql"))
        .execute(pool)
        .await?;
    Ok(())
}
