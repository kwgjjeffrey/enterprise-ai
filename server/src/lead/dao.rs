use super::model::{
    Lead, LeadInput, LeadNote, LeadQuery, LeadSummary, LockedLead, NoteInput, TalentNote,
};
use sqlx::{PgConnection, PgPool};
use uuid::Uuid;

const LEAD_FIELDS: &str =
    "id, owner_id, name, email, phone_e164, resume, headline, company, location, source, converted_talent_id,
    (extract(epoch from converted_at)*1000)::bigint AS converted_at";
const LEAD_NOTE_FIELDS: &str =
    "id, author, body, (extract(epoch from created_at)*1000)::bigint AS created_at,
    (extract(epoch from updated_at)*1000)::bigint AS updated_at";
const TALENT_NOTE_FIELDS: &str =
    "id, author, body, (extract(epoch from created_at)*1000)::bigint AS created_at,
    source_lead_id, (extract(epoch from source_created_at)*1000)::bigint AS source_created_at";

pub async fn list(pool: &PgPool, query: LeadQuery) -> sqlx::Result<Vec<LeadSummary>> {
    crate::telemetry::step("ats.db.lead.list", async {
    sqlx::query_as(&format!("SELECT {LEAD_FIELDS} FROM leads
        WHERE ($1 = '' OR strpos(lower(concat_ws(' ', name, email, headline, company, location, source, phone_e164)),lower($1)) > 0)
          AND ($2::boolean IS NULL OR (converted_talent_id IS NOT NULL)=$2)
          AND ($3::uuid IS NULL OR converted_talent_id=$3)
        ORDER BY created_at DESC,id"))
        .bind(query.q).bind(query.status.as_ref().map(|status| status.converted())).bind(query.talent_id)
        .fetch_all(pool).await

    }).await
}

pub async fn get(pool: &PgPool, id: Uuid) -> sqlx::Result<Option<Lead>> {
    sqlx::query_as(&format!("SELECT {LEAD_FIELDS},
        COALESCE((SELECT jsonb_agg(jsonb_build_object('id', n.id, 'author', n.author, 'body', n.body,
            'createdAt', (extract(epoch from n.created_at)*1000)::bigint, 'updatedAt', (extract(epoch from n.updated_at)*1000)::bigint)
            ORDER BY n.created_at DESC,n.id) FROM lead_notes n WHERE n.lead_id=leads.id), '[]'::jsonb) AS notes
        FROM leads WHERE id=$1"))
        .bind(id).fetch_optional(pool).await
}

pub async fn create(pool: &PgPool, input: LeadInput) -> sqlx::Result<Uuid> {
    sqlx::query_scalar(
        "INSERT INTO leads (name,email,phone_e164,headline,company,location,source,resume,owner_id)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id",
    )
    .bind(input.name)
    .bind(input.email)
    .bind(input.phone_e164)
    .bind(input.headline)
    .bind(input.company)
    .bind(input.location)
    .bind(input.source)
    .bind(sqlx::types::Json(input.resume.unwrap_or_default()))
    .bind(input.owner_id)
    .fetch_one(pool)
    .await
}

pub async fn update(pool: &PgPool, id: Uuid, input: LeadInput) -> sqlx::Result<Option<Uuid>> {
    sqlx::query_scalar("UPDATE leads SET name=$2,email=$3,phone_e164=$4,headline=$5,company=$6,location=$7,source=$8,resume=COALESCE($9,resume),owner_id=$10 WHERE id=$1 RETURNING id")
        .bind(id).bind(input.name).bind(input.email).bind(input.phone_e164).bind(input.headline)
        .bind(input.company).bind(input.location).bind(input.source).bind(input.resume.map(sqlx::types::Json)).bind(input.owner_id).fetch_optional(pool).await
}

pub async fn lock(conn: &mut PgConnection, id: Uuid) -> sqlx::Result<Option<LockedLead>> {
    sqlx::query_as("SELECT resume,name,email,phone_e164,headline,company,location,converted_talent_id FROM leads WHERE id=$1 FOR UPDATE")
        .bind(id).fetch_optional(conn).await
}

pub async fn add_note(
    conn: &mut PgConnection,
    lead_id: Uuid,
    input: NoteInput,
    author: &str,
) -> sqlx::Result<LeadNote> {
    sqlx::query_as(&format!("INSERT INTO lead_notes (lead_id,author,body) VALUES ($1,$2,$3) RETURNING {LEAD_NOTE_FIELDS}"))
        .bind(lead_id).bind(author).bind(input.body).fetch_one(conn).await
}

pub async fn update_note(
    conn: &mut PgConnection,
    lead_id: Uuid,
    id: Uuid,
    input: NoteInput,
) -> sqlx::Result<Option<LeadNote>> {
    // Editing communication text does not rewrite its original attribution.
    sqlx::query_as(&format!("UPDATE lead_notes SET body=$3,updated_at=now() WHERE lead_id=$1 AND id=$2 RETURNING {LEAD_NOTE_FIELDS}"))
        .bind(lead_id).bind(id).bind(input.body).fetch_optional(conn).await
}

pub async fn snapshot_notes(
    conn: &mut PgConnection,
    lead_id: Uuid,
    talent_id: Uuid,
) -> sqlx::Result<()> {
    sqlx::query("INSERT INTO talent_notes (talent_id,author,body,source_lead_id,source_lead_note_id,source_created_at)
        SELECT $2,author,body,lead_id,id,created_at FROM lead_notes WHERE lead_id=$1")
        .bind(lead_id).bind(talent_id).execute(conn).await?;
    Ok(())
}

pub async fn mark_converted(
    conn: &mut PgConnection,
    lead_id: Uuid,
    talent_id: Uuid,
    phone: &str,
) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE leads SET converted_talent_id=$2,converted_at=now(),phone_e164=$3 WHERE id=$1",
    )
    .bind(lead_id)
    .bind(talent_id)
    .bind(phone)
    .execute(conn)
    .await?;
    Ok(())
}

pub async fn talent_exists(pool: &PgPool, id: Uuid) -> sqlx::Result<bool> {
    sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM talents WHERE id=$1)")
        .bind(id)
        .fetch_one(pool)
        .await
}

pub async fn talent_notes(pool: &PgPool, id: Uuid) -> sqlx::Result<Vec<TalentNote>> {
    sqlx::query_as(&format!(
        "SELECT {TALENT_NOTE_FIELDS} FROM talent_notes WHERE talent_id=$1
        ORDER BY COALESCE(source_created_at,created_at) DESC,id"
    ))
    .bind(id)
    .fetch_all(pool)
    .await
}

pub async fn add_talent_note(
    pool: &PgPool,
    id: Uuid,
    input: NoteInput,
    author: &str,
) -> sqlx::Result<Option<TalentNote>> {
    sqlx::query_as(&format!(
        "INSERT INTO talent_notes (talent_id,author,body)
        SELECT id,$2,$3 FROM talents WHERE id=$1 RETURNING {TALENT_NOTE_FIELDS}"
    ))
    .bind(id)
    .bind(author)
    .bind(input.body)
    .fetch_optional(pool)
    .await
}

pub async fn seed(pool: &PgPool) -> sqlx::Result<()> {
    sqlx::raw_sql(include_str!("seed.sql"))
        .execute(pool)
        .await?;
    Ok(())
}

pub async fn update_cell(
    pool: &PgPool,
    id: Uuid,
    column: &str,
    value: serde_json::Value,
) -> sqlx::Result<bool> {
    // Column is selected exclusively by the typed service match, never by client text.
    let expression = if column == "resume" {
        "$2"
    } else if column == "owner_id" {
        "($2 #>> '{}')::uuid"
    } else {
        "$2 #>> '{}'"
    };
    Ok(sqlx::query(&format!(
        "UPDATE leads SET {column}={expression} WHERE id=$1"
    ))
    .bind(id)
    .bind(sqlx::types::Json(value))
    .execute(pool)
    .await?
    .rows_affected()
        == 1)
}
