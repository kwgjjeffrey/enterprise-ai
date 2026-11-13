use super::{
    dao,
    model::{
        Conversion, ConversionInput, Lead, LeadInput, LeadNote, LeadQuery, LeadSummary, NoteInput,
        TalentNote,
    },
};
use crate::{
    http::{ApiError, text},
    talent::dao::{TalentFromLead, find_or_create_from_lead},
};
use sqlx::PgPool;
use uuid::Uuid;

const MISSING: ApiError = ApiError::NotFound("Lead not found.");
const TALENT_MISSING: ApiError = ApiError::NotFound("Talent profile not found.");

pub async fn list(pool: &PgPool, mut query: LeadQuery) -> Result<Vec<LeadSummary>, ApiError> {
    text(&mut query.q, "Search", 120, false)?;
    Ok(dao::list(pool, query).await?)
}

pub async fn get(pool: &PgPool, id: Uuid) -> Result<Lead, ApiError> {
    dao::get(pool, id).await?.ok_or(MISSING)
}

pub async fn save(pool: &PgPool, id: Option<Uuid>, mut input: LeadInput) -> Result<Lead, ApiError> {
    text(&mut input.name, "Name", 180, true)?;
    text(&mut input.email, "Email", 320, false)?;
    text(&mut input.headline, "Role", 180, false)?;
    text(&mut input.company, "Company", 180, false)?;
    text(&mut input.location, "Location", 120, false)?;
    text(&mut input.source, "Source", 180, false)?;
    input.phone_e164 = normalize_phone(input.phone_e164.as_deref())?;
    let id = match id {
        Some(id) => dao::update(pool, id, input).await?.ok_or(MISSING)?,
        None => dao::create(pool, input).await?,
    };
    get(pool, id).await
}

pub async fn save_note(
    pool: &PgPool,
    lead_id: Uuid,
    id: Option<Uuid>,
    mut input: NoteInput,
) -> Result<LeadNote, ApiError> {
    validate_note(&mut input)?;
    let mut tx = pool.begin().await?;
    // The same row lock serializes note edits with conversion and snapshotting.
    let lead = dao::lock(&mut tx, lead_id).await?.ok_or(MISSING)?;
    if lead.converted_talent_id.is_some() {
        return Err(ApiError::Conflict(
            "This lead was converted. Add notes on its Talent profile.",
        ));
    }
    let note = match id {
        Some(id) => dao::update_note(&mut tx, lead_id, id, input)
            .await?
            .ok_or(ApiError::NotFound("Lead note not found."))?,
        None => dao::add_note(&mut tx, lead_id, input).await?,
    };
    tx.commit().await?;
    Ok(note)
}

pub async fn convert(
    pool: &PgPool,
    lead_id: Uuid,
    input: ConversionInput,
) -> Result<Conversion, ApiError> {
    let mut tx = pool.begin().await?;
    let lead = dao::lock(&mut tx, lead_id).await?.ok_or(MISSING)?;
    if let Some(talent_id) = lead.converted_talent_id {
        return Ok(Conversion { talent_id });
    }
    let phone = normalize_phone(input.phone_e164.as_deref())?
        .or(lead.phone_e164)
        .ok_or_else(|| {
            ApiError::Invalid(
                "Enter a phone number with its country code to convert this lead.".to_owned(),
            )
        })?;
    let availability = input.availability.as_deref().unwrap_or("in_conversation");
    if !(0..=60).contains(&input.experience_years)
        || !matches!(availability, "open" | "in_conversation" | "unavailable")
    {
        return Err(ApiError::Invalid(
            "Check the experience and availability values.".to_owned(),
        ));
    }
    let talent_id = find_or_create_from_lead(
        &mut tx,
        TalentFromLead {
            phone: &phone,
            name: &lead.name,
            email: &lead.email,
            headline: &lead.headline,
            company: &lead.company,
            location: &lead.location,
            experience_years: input.experience_years,
            availability,
            resume: &lead.resume,
        },
    )
    .await?;
    dao::snapshot_notes(&mut tx, lead_id, talent_id).await?;
    dao::mark_converted(&mut tx, lead_id, talent_id, &phone).await?;
    tx.commit().await?;
    Ok(Conversion { talent_id })
}

pub async fn talent_notes(pool: &PgPool, talent_id: Uuid) -> Result<Vec<TalentNote>, ApiError> {
    if !dao::talent_exists(pool, talent_id).await? {
        return Err(TALENT_MISSING);
    }
    Ok(dao::talent_notes(pool, talent_id).await?)
}

pub async fn add_talent_note(
    pool: &PgPool,
    talent_id: Uuid,
    mut input: NoteInput,
) -> Result<TalentNote, ApiError> {
    validate_note(&mut input)?;
    dao::add_talent_note(pool, talent_id, input)
        .await?
        .ok_or(TALENT_MISSING)
}

fn validate_note(input: &mut NoteInput) -> Result<(), ApiError> {
    text(&mut input.author, "Author", 120, false)?;
    text(&mut input.body, "Note", 12_000, true)
}

pub(crate) fn normalize_phone(phone: Option<&str>) -> Result<Option<String>, ApiError> {
    let Some(phone) = phone.filter(|phone| !phone.trim().is_empty()) else {
        return Ok(None);
    };
    let normalized: String = phone
        .chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '-' | '(' | ')'))
        .collect();
    let digits = normalized.strip_prefix('+').unwrap_or_default();
    if !(7..=15).contains(&digits.len())
        || digits.starts_with('0')
        || !digits.bytes().all(|digit| digit.is_ascii_digit())
    {
        return Err(ApiError::Invalid(
            "Use an international phone number such as +12025550123.".to_owned(),
        ));
    }
    Ok(Some(normalized))
}

pub async fn update_cell(
    pool: &PgPool,
    id: Uuid,
    input: super::model::LeadCellInput,
) -> Result<Lead, ApiError> {
    use super::model::LeadCellInput;
    let (column, value) = match input {
        LeadCellInput::Resume(resume) => (
            "resume",
            serde_json::to_value(resume).expect("Resume serializes to JSON"),
        ),
        LeadCellInput::PhoneE164(phone) => (
            "phone_e164",
            serde_json::json!(normalize_phone(Some(&phone))?),
        ),
        input => {
            let (column, label, mut value, max, required) = match input {
                LeadCellInput::Name(value) => ("name", "Name", value, 180, true),
                LeadCellInput::Email(value) => ("email", "Email", value, 320, false),
                LeadCellInput::Headline(value) => ("headline", "Role", value, 180, false),
                LeadCellInput::Company(value) => ("company", "Company", value, 180, false),
                LeadCellInput::Location(value) => ("location", "Location", value, 120, false),
                LeadCellInput::Source(value) => ("source", "Source", value, 180, false),
                _ => unreachable!(),
            };
            text(&mut value, label, max, required)?;
            (column, serde_json::json!(value))
        }
    };
    if !dao::update_cell(pool, id, column, value).await? {
        return Err(MISSING);
    }
    get(pool, id).await
}
