use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::PgPool;
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Column {
    name: String,
    #[serde(rename = "type")]
    kind: String,
    #[serde(default)]
    description: String,
    #[serde(default = "yes")]
    nullable: bool,
}
fn yes() -> bool {
    true
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Create {
    name: String,
    #[serde(default)]
    description: String,
    columns: Vec<Column>,
    #[serde(default)]
    rows: Vec<Value>,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Append {
    pub rows: Vec<Value>,
}

fn identifier(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 63
        && value.as_bytes()[0].is_ascii_lowercase()
        && value
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
}
fn column_type(kind: &str) -> Option<&'static str> {
    match kind {
        "text" => Some("text"),
        "integer" => Some("integer"),
        "bigint" => Some("bigint"),
        "numeric" => Some("numeric"),
        "boolean" => Some("boolean"),
        "uuid" => Some("uuid"),
        "date" => Some("date"),
        "timestamptz" => Some("timestamp with time zone"),
        "jsonb" => Some("jsonb"),
        _ => None,
    }
}
fn rows_valid(rows: &[Value], names: &[String]) -> Result<(), ApiError> {
    if rows.len() > 10_000 {
        return Err(ApiError::Invalid(
            "Import at most 10,000 rows per request.".into(),
        ));
    }
    for row in rows {
        let object = row.as_object().ok_or_else(|| {
            ApiError::Invalid("Every row must be an object keyed by column name.".into())
        })?;
        if object.keys().any(|name| !names.contains(name)) {
            return Err(ApiError::Invalid(
                "A row contains an undeclared column.".into(),
            ));
        }
    }
    Ok(())
}
fn physical(id: Uuid) -> String {
    format!("user_data.\"t_{}\"", id.simple())
}

pub async fn create(
    state: &Assets,
    actor: Uuid,
    access: &AssetAccess,
    headers: &HeaderMap,
    input: Create,
) -> Result<Value, ApiError> {
    if !identifier(&input.name)
        || input.description.chars().count() > 2000
        || input.columns.is_empty()
        || input.columns.len() > 100
    {
        return Err(ApiError::Invalid(
            "Use a lowercase table name, a description up to 2,000 characters, and 1–100 columns."
                .into(),
        ));
    }
    let path = format!("users/{actor}/tables/{}", input.name);
    if !access.permits(std::slice::from_ref(&path)) {
        return Err(ApiError::Forbidden(
            "This credential cannot create personal tables.",
        ));
    }
    let mut names = Vec::new();
    for column in &input.columns {
        if !identifier(&column.name)
            || names.contains(&column.name)
            || column_type(&column.kind).is_none()
            || column.description.chars().count() > 2000
        {
            return Err(ApiError::Invalid(
                "Use unique lowercase column names and supported SQL types.".into(),
            ));
        }
        names.push(column.name.clone());
    }
    rows_valid(&input.rows, &names)?;
    let mut tx = state.pool.begin().await?;
    // Serialize only this user's table name, including retries after partial registration.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(&path)
        .execute(&mut *tx)
        .await?;
    let prior: Option<(Uuid, Option<String>)> =
        sqlx::query_as("SELECT id,pending_source FROM user_tables WHERE owner_id=$1 AND name=$2")
            .bind(actor)
            .bind(&input.name)
            .fetch_optional(&mut *tx)
            .await?;
    let id = if let Some((id, _)) = &prior {
        *id
    } else {
        sqlx::query_scalar("SELECT gen_random_uuid()")
            .fetch_one(&mut *tx)
            .await?
    };
    let document = json!({"type":"table","display_name":input.name,"description":input.description,
        "columns":input.columns.iter().map(|c| json!({"name":c.name,"type":column_type(&c.kind),"description":c.description,"nullable":c.nullable})).collect::<Vec<_>>(),
        "invocation":{"kind":"sql","target":"recruitment","source":"recruitment","endpoint":"/api/sql/query","schema":"user_data","table":format!("t_{}",id.simple())}});
    let source = document.to_string();
    if source.len() > 256 * 1024 {
        return Err(ApiError::Invalid(
            "The table definition is too large. Shorten its column descriptions.".into(),
        ));
    }
    if let Some((_, pending)) = prior {
        if pending.as_deref() != Some(&source) {
            return Err(ApiError::Conflict(
                "A table with this name already exists. Choose another name.",
            ));
        }
        // The initial rows were already committed. A retry only repeats registration.
    } else {
        let definitions = input
            .columns
            .iter()
            .map(|c| {
                format!(
                    "\"{}\" {}{}",
                    c.name,
                    column_type(&c.kind).expect("validated"),
                    if c.nullable { "" } else { " NOT NULL" }
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        let table = physical(id);
        sqlx::query(&format!("CREATE TABLE {table} ({definitions})"))
            .execute(&mut *tx)
            .await?;
        sqlx::query(&format!("ALTER TABLE {table} ENABLE ROW LEVEL SECURITY"))
            .execute(&mut *tx)
            .await?;
        sqlx::query(&format!("ALTER TABLE {table} FORCE ROW LEVEL SECURITY"))
            .execute(&mut *tx)
            .await?;
        sqlx::query(&format!("CREATE POLICY personal_owner ON {table} USING (current_setting('ats.actor',true) = '{actor}') WITH CHECK (current_setting('ats.actor',true) = '{actor}')")).execute(&mut *tx).await?;
        sqlx::query(&format!("GRANT SELECT ON {table} TO ats_sql_reader"))
            .execute(&mut *tx)
            .await?;
        sqlx::query("SELECT set_config('ats.actor',$1,true)")
            .bind(actor.to_string())
            .execute(&mut *tx)
            .await?;
        if !input.rows.is_empty() {
            sqlx::query(&format!("INSERT INTO {table} SELECT * FROM jsonb_populate_recordset(NULL::{table},$1::jsonb)"))
                .bind(json!(input.rows)).execute(&mut *tx).await.map_err(import_error)?;
        }
        sqlx::query("INSERT INTO user_tables(id,owner_id,name,asset_path,pending_source) VALUES($1,$2,$3,$4,$5)")
            .bind(id).bind(actor).bind(&input.name).bind(&path).bind(&source).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    if state
        .call(
            headers,
            "/v1/assets",
            Some(&json!({"asset_path":path,"source":source})),
        )
        .await
        .is_err()
    {
        return Ok(
            json!({"id":id,"assetPath":path,"status":"pending_registration","message":"Data is stored. Retry the same create request to complete asset registration; rows will not be imported twice."}),
        );
    }
    sqlx::query("UPDATE user_tables SET pending_source=NULL WHERE id=$1 AND owner_id=$2")
        .bind(id)
        .bind(actor)
        .execute(&state.pool)
        .await?;
    Ok(json!({"id":id,"assetPath":path,"status":"ready"}))
}
fn import_error(error: sqlx::Error) -> ApiError {
    if error
        .as_database_error()
        .and_then(|e| e.code())
        .is_some_and(|code| code.starts_with("22") || code.starts_with("23"))
    {
        ApiError::Invalid(
            "Row values do not match the table's column types or required fields.".into(),
        )
    } else {
        ApiError::Database(error)
    }
}
pub async fn append(
    pool: &PgPool,
    actor: Uuid,
    id: Uuid,
    access: &AssetAccess,
    input: Append,
) -> Result<Value, ApiError> {
    let path: String = sqlx::query_scalar(
        "SELECT asset_path FROM user_tables WHERE id=$1 AND owner_id=$2 AND pending_source IS NULL",
    )
    .bind(id)
    .bind(actor)
    .fetch_optional(pool)
    .await?
    .ok_or(ApiError::NotFound(
        "Table not found or registration is pending.",
    ))?;
    if !access.permits(&[path]) {
        return Err(ApiError::Forbidden(
            "This credential cannot write this table.",
        ));
    }
    let names:Vec<String> = sqlx::query_scalar("SELECT column_name FROM information_schema.columns WHERE table_schema='user_data' AND table_name=$1 ORDER BY ordinal_position")
        .bind(format!("t_{}",id.simple())).fetch_all(pool).await?;
    rows_valid(&input.rows, &names)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT set_config('ats.actor',$1,true)")
        .bind(actor.to_string())
        .execute(&mut *tx)
        .await?;
    let table = physical(id);
    let result = sqlx::query(&format!(
        "INSERT INTO {table} SELECT * FROM jsonb_populate_recordset(NULL::{table},$1::jsonb)"
    ))
    .bind(json!(input.rows))
    .execute(&mut *tx)
    .await
    .map_err(import_error)?;
    tx.commit().await?;
    Ok(json!({"insertedRows":result.rows_affected()}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn declarations_cannot_inject_identifiers_or_sql_types() {
        for name in ["", "../table", "x\"; DROP TABLE jobs", "1name", "Upper"] {
            assert!(!identifier(name));
        }
        assert!(identifier("sales_2026"));
        assert!(column_type("text; DROP TABLE jobs").is_none());
        assert!(rows_valid(&[json!({"hidden":1})], &["amount".into()]).is_err());
    }
}
