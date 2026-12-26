use super::model::{ListQuery, Resume, TalentDetail, TalentFacets, TalentListRow};
use sqlx::{PgPool, Row, types::Json};
use uuid::Uuid;

pub async fn list(
    pool: &PgPool,
    query: &ListQuery,
    offset: i64,
    limit: i64,
) -> sqlx::Result<(Vec<TalentListRow>, i64)> {
    crate::telemetry::step("ats.db.talent.list", async {
    // One statement keeps the count and page on the same PostgreSQL snapshot.
    let row = sqlx::query(
        "WITH matches AS (
            SELECT id, name
            FROM talents
            WHERE ($1::text IS NULL
              OR strpos(lower(concat_ws(' ', name, headline, company, location, resume->'skills')), lower($1)) > 0
              OR EXISTS (SELECT 1 FROM unnest(tags) AS tag(value) WHERE strpos(lower(value), lower($1)) > 0)
              OR EXISTS (SELECT 1 FROM jsonb_path_query(resume, '$.experience[*]') AS work(entry)
                WHERE strpos(lower(concat_ws(' ', entry->>'company', entry->>'role', entry->>'description')), lower($1)) > 0)
              OR EXISTS (SELECT 1 FROM jsonb_path_query(resume, '$.education[*]') AS education(entry)
                WHERE strpos(lower(concat_ws(' ', entry->>'school', entry->>'degree', entry->>'field')), lower($1)) > 0))
              AND ($2::text IS NULL OR location = $2)
              AND ($3::text IS NULL OR availability = $3)
              AND ($4::smallint IS NULL OR (SELECT experience_years FROM talent_career(resume)) >= $4)
         ), page AS (
            SELECT id FROM matches ORDER BY lower(name), id LIMIT $5 OFFSET $6
         ), records AS (
            SELECT id, name, headline, company, location, (SELECT experience_years FROM talent_career(resume)) AS \"experienceYears\",
                   availability, tags, resume
            FROM page JOIN talents USING (id)
         )
         SELECT (SELECT count(*) FROM matches) AS total,
                COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY lower(name), id) FROM records r), '[]'::jsonb) AS items",
    )
    .bind(&query.q).bind(&query.location).bind(&query.availability).bind(query.min_experience)
    .bind(limit).bind(offset).fetch_one(pool).await?;
    Ok((
        row.try_get::<Json<Vec<TalentListRow>>, _>("items")?.0,
        row.try_get("total")?,
    ))

    }).await
}

// Keep the reference projection separate from the contact and resume DTO.
pub async fn reference(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<(String, String, String)>> {
    sqlx::query_as(
        "SELECT left(name,120),left(headline,180),left(company,120) FROM talents WHERE id=$1",
    )
    .bind(id)
    .fetch_optional(pool)
    .await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<TalentDetail>> {
    crate::telemetry::step("ats.db.talent.get", async {
        sqlx::query_as(
            "SELECT id, name, headline, company, location, (SELECT experience_years FROM talent_career(resume)) AS experience_years,
        availability, tags, phone_e164, email, resume FROM talents WHERE id = $1",
        )
        .bind(id)
        .fetch_optional(pool)
        .await
    })
    .await
}

pub async fn facets(pool: &PgPool) -> sqlx::Result<TalentFacets> {
    crate::telemetry::step("ats.db.talent.facets", async {
    let row = sqlx::query("SELECT COALESCE(array_agg(DISTINCT location ORDER BY location) FILTER (WHERE btrim(location) <> ''), ARRAY[]::text[]) AS locations,
        count(*) AS total, count(*) FILTER (WHERE availability = 'open') AS open,
        count(*) FILTER (WHERE availability = 'in_conversation') AS in_conversation FROM talents")
        .fetch_one(pool).await?;
    Ok(TalentFacets {
        locations: row.try_get("locations")?,
        total: row.try_get("total")?,
        open: row.try_get("open")?,
        in_conversation: row.try_get("in_conversation")?,
    })

    }).await
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct SeedTalent {
    phone_e164: String,
    name: String,
    email: String,
    headline: String,
    company: String,
    location: String,
    experience_years: i16,
    availability: String,
    tags: Vec<String>,
    resume: Resume,
}

pub async fn seed(pool: &PgPool) -> anyhow::Result<()> {
    let rows: Vec<SeedTalent> = serde_json::from_str(include_str!("seed.json"))?;
    let mut transaction = pool.begin().await?;
    for row in rows {
        sqlx::query(
            "INSERT INTO talents (phone_e164, name, email, headline, company, location,
            experience_years, availability, tags, resume) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            ON CONFLICT (phone_e164) DO NOTHING",
        )
        .bind(row.phone_e164)
        .bind(row.name)
        .bind(row.email)
        .bind(row.headline)
        .bind(row.company)
        .bind(row.location)
        .bind(row.experience_years)
        .bind(row.availability)
        .bind(row.tags)
        .bind(Json(row.resume))
        .execute(&mut *transaction)
        .await?;
    }
    transaction.commit().await?;
    Ok(())
}

pub struct TalentFromLead<'a> {
    pub resume: &'a Resume,
    pub phone: &'a str,
    pub name: &'a str,
    pub email: &'a str,
    pub headline: &'a str,
    pub company: &'a str,
    pub location: &'a str,
    pub availability: &'a str,
}

pub async fn find_or_create_from_lead(
    conn: &mut sqlx::PgConnection,
    input: TalentFromLead<'_>,
) -> sqlx::Result<Uuid> {
    let mut resume = input.resume.clone();
    // A lead may only have a company/title. Preserve those facts in work history
    // without inventing dates, so conversion still has a single career source.
    if !resume
        .experience
        .iter()
        .any(|work| !work.role.trim().is_empty() || !work.company.trim().is_empty())
        && (!input.headline.trim().is_empty() || !input.company.trim().is_empty())
    {
        resume.experience.push(super::model::Experience {
            extra: Default::default(),
            role: input.headline.to_owned(),
            company: input.company.to_owned(),
            start: String::new(),
            end: None,
            description: String::new(),
        });
    }
    let created = sqlx::query_scalar(
        "INSERT INTO talents (phone_e164,name,email,location,availability,resume)
        VALUES ($1,$2,NULLIF($3,''),$4,$5,$6) ON CONFLICT (phone_e164) DO NOTHING RETURNING id",
    )
    .bind(input.phone)
    .bind(input.name)
    .bind(input.email)
    .bind(input.location)
    .bind(input.availability)
    .bind(Json(resume))
    .fetch_optional(&mut *conn)
    .await?;
    if let Some(id) = created {
        return Ok(id);
    }
    // A separate statement observes a concurrent conversion that won the unique-phone insert.
    sqlx::query_scalar("SELECT id FROM talents WHERE phone_e164=$1 FOR KEY SHARE")
        .bind(input.phone)
        .fetch_one(conn)
        .await
}

pub async fn save(
    conn: &mut sqlx::PgConnection,
    id: Option<Uuid>,
    input: super::model::TalentInput,
) -> sqlx::Result<Option<Uuid>> {
    let query = if id.is_some() {
        "UPDATE talents SET name=$2,phone_e164=$3,email=$4,location=$5,availability=$6,tags=$7,resume=$8 WHERE id=$1 RETURNING id"
    } else {
        "INSERT INTO talents (id,name,phone_e164,email,location,availability,tags,resume) VALUES (COALESCE($1,gen_random_uuid()),$2,$3,$4,$5,$6,$7,$8) RETURNING id"
    };
    sqlx::query_scalar(query)
        .bind(id)
        .bind(input.name)
        .bind(input.phone_e164)
        .bind(input.email)
        .bind(input.location)
        .bind(input.availability)
        .bind(input.tags)
        .bind(Json(input.resume))
        .fetch_optional(conn)
        .await
}
