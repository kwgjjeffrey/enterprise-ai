use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::http::HeaderMap;
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;
type ExistingTable = (
    Uuid,
    Option<String>,
    bool,
    Option<Uuid>,
    Option<String>,
    i64,
);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Column {
    pub(super) name: String,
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
    pub(super) name: String,
    #[serde(default)]
    pub(super) description: String,
    pub(super) columns: Vec<Column>,
    #[serde(default)]
    pub(super) rows: Vec<Value>,
    #[serde(skip)]
    pub(super) import: Option<super::imports::ImportStart>,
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
pub(super) fn rows_valid(rows: &[Value], names: &[String]) -> Result<(), ApiError> {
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
pub(super) fn namespace(actor: crate::auth::UserId) -> String {
    format!("u_{actor}")
}
pub(super) fn physical(schema: &str, name: &str) -> String {
    format!(
        "\"{}\".\"{}\"",
        schema.replace('"', "\"\""),
        name.replace('"', "\"\"")
    )
}

// Generic data writes may target only the authenticated owner's canonical storage.
// Recheck registry bindings before composing SQL, even if metadata is inconsistent.
pub(super) fn owned_storage(
    actor: crate::auth::UserId,
    path: &str,
    schema: &str,
    table: &str,
) -> Result<(), ApiError> {
    if schema != namespace(actor)
        || !identifier(table)
        || path != format!("users/{actor}/tables/{table}")
    {
        return Err(ApiError::Forbidden(
            "Only your personal tables support data updates.",
        ));
    }
    Ok(())
}

fn import_digest(source: &str, start: &super::imports::ImportStart) -> String {
    format!(
        "{:x}",
        Sha256::digest(
            format!(
                "{source}|{}|{}|{}",
                start.expected_rows, start.source_sha256, start.source_name
            )
            .as_bytes()
        )
    )
}

pub async fn create(
    state: &Assets,
    actor: crate::auth::UserId,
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
    if let Some(start) = &input.import {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("import:{actor}:{}", start.key))
            .execute(&mut *tx)
            .await?;
        let existing: Option<String> =
            sqlx::query_scalar("SELECT name FROM user_tables WHERE owner_id=$1 AND import_key=$2")
                .bind(actor)
                .bind(start.key)
                .fetch_optional(&mut *tx)
                .await?;
        if existing.as_ref().is_some_and(|name| name != &input.name) {
            return Err(ApiError::Conflict(
                "This import key belongs to another table name.",
            ));
        }
    }
    // Serialize only this user's table name, including retries after partial registration.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
        .bind(&path)
        .execute(&mut *tx)
        .await?;
    let prior: Option<ExistingTable> =
        sqlx::query_as("SELECT id,pending_source,importing,import_key,import_fingerprint,imported_rows FROM user_tables WHERE owner_id=$1 AND name=$2")
            .bind(actor)
            .bind(&input.name)
            .fetch_optional(&mut *tx)
            .await?;
    let id = if let Some((id, ..)) = &prior {
        *id
    } else {
        sqlx::query_scalar("SELECT gen_random_uuid()")
            .fetch_one(&mut *tx)
            .await?
    };
    let mut document = json!({"type":"table","display_name":input.name,"description":input.description,
        "columns":input.columns.iter().map(|c| json!({"name":c.name,"type":column_type(&c.kind),"description":c.description,"nullable":c.nullable})).collect::<Vec<_>>(),
        "invocation":{"kind":"sql","target":"recruitment","source":"recruitment","endpoint":"/api/sql/query","schema":namespace(actor),"table":input.name}});
    if let Some(start) = &input.import {
        document["provenance"] = json!({"kind":"file_import","name":start.source_name,"sha256":start.source_sha256,"row_count":start.expected_rows,"table_id":id});
    }
    let source = document.to_string();
    let import_fingerprint = input
        .import
        .as_ref()
        .map(|start| import_digest(&source, start));
    if source.len() > 256 * 1024 {
        return Err(ApiError::Invalid(
            "The table definition is too large. Shorten its column descriptions.".into(),
        ));
    }
    if let Some((_, pending, importing, key, fingerprint, imported)) = prior {
        if let Some(start) = &input.import {
            let mut matches = key == Some(start.key) && fingerprint == import_fingerprint;
            if key == Some(start.key) && !matches {
                // Old receipts hash the original physical namespace. Reconstruct
                // that exact definition; only a proven namespace-only migration
                // may update the fingerprint. File/schema changes still conflict.
                let legacy: Option<String> =
                    sqlx::query_scalar("SELECT old_id FROM auth_user_id_history WHERE user_id=$1")
                        .bind(actor)
                        .fetch_optional(&mut *tx)
                        .await?;
                if let Some(old) = legacy {
                    let mut previous = document.clone();
                    previous["invocation"]["schema"] = json!(format!("u_{}", old.replace('-', "")));
                    matches = fingerprint.as_deref()
                        == Some(import_digest(&previous.to_string(), start).as_str());
                    if matches {
                        sqlx::query("UPDATE user_tables SET import_fingerprint=$1 WHERE id=$2")
                            .bind(&import_fingerprint)
                            .bind(id)
                            .execute(&mut *tx)
                            .await?;
                    }
                }
            }
            if !matches {
                return Err(ApiError::Conflict(
                    "A different import or table already uses this name.",
                ));
            }
            tx.commit().await?;
            return Ok(
                json!({"id":id,"assetPath":path,"status":if importing {"importing"} else if pending.is_some(){"pending_registration"}else{"ready"},"importedRows":imported,"expectedRows":start.expected_rows}),
            );
        }
        if importing
            || pending
                .as_deref()
                .and_then(|value| serde_json::from_str::<Value>(value).ok())
                .as_ref()
                != Some(&document)
        {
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
        let schema = namespace(actor);
        let table = physical(&schema, &input.name);
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))")
            .bind(format!("schema:{actor}"))
            .execute(&mut *tx)
            .await?;
        sqlx::query(&format!("CREATE SCHEMA IF NOT EXISTS \"{schema}\""))
            .execute(&mut *tx)
            .await?;
        sqlx::query(&format!(
            "GRANT USAGE ON SCHEMA \"{schema}\" TO ats_sql_reader"
        ))
        .execute(&mut *tx)
        .await?;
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
        sqlx::query("INSERT INTO user_tables(id,owner_id,name,asset_path,pending_source,physical_schema,physical_table,importing,import_key,import_fingerprint,source_name,source_sha256,expected_rows,imported_rows) VALUES($1,$2,$3,$4,$5,$6,$3,$7,$8,$9,$10,$11,$12,$13)")
            .bind(id).bind(actor).bind(&input.name).bind(&path).bind(&source).bind(schema).bind(input.import.is_some())
            .bind(input.import.as_ref().map(|s|s.key)).bind(import_fingerprint).bind(input.import.as_ref().map(|s|&s.source_name))
            .bind(input.import.as_ref().map(|s|&s.source_sha256)).bind(input.import.as_ref().map(|s|s.expected_rows)).bind(input.rows.len() as i64).execute(&mut *tx).await?;
    }
    tx.commit().await?;
    if let Some(start) = &input.import {
        return Ok(
            json!({"id":id,"assetPath":path,"status":"importing","importedRows":0,"expectedRows":start.expected_rows}),
        );
    }
    register(state, actor, id, headers).await
}
pub(super) async fn register(
    state: &Assets,
    actor: crate::auth::UserId,
    id: Uuid,
    headers: &HeaderMap,
) -> Result<Value, ApiError> {
    let (path,source,schema,table):(String,Option<String>,String,String)=sqlx::query_as("SELECT asset_path,pending_source,physical_schema,physical_table FROM user_tables WHERE id=$1 AND owner_id=$2 AND NOT importing")
        .bind(id).bind(actor).fetch_optional(&state.pool).await?.ok_or(ApiError::NotFound("Table is not ready for registration."))?;
    owned_storage(actor, &path, &schema, &table)?;
    let Some(source) = source else {
        return Ok(json!({"id":id,"assetPath":path,"status":"ready"}));
    };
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
pub(super) fn import_error(error: sqlx::Error) -> ApiError {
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
    actor: crate::auth::UserId,
    id: Uuid,
    access: &AssetAccess,
    input: Append,
) -> Result<Value, ApiError> {
    let (path,schema,table): (String,String,String) = sqlx::query_as(
        "SELECT asset_path,physical_schema,physical_table FROM user_tables WHERE id=$1 AND owner_id=$2 AND pending_source IS NULL AND NOT importing",
    )
    .bind(id)
    .bind(actor)
    .fetch_optional(pool)
    .await?
    .ok_or(ApiError::NotFound(
        "Table not found or registration is pending.",
    ))?;
    owned_storage(actor, &path, &schema, &table)?;
    if !access.permits(&[path]) {
        return Err(ApiError::Forbidden(
            "This credential cannot write this table.",
        ));
    }
    let names:Vec<String> = sqlx::query_scalar("SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2 ORDER BY ordinal_position")
        .bind(&schema).bind(&table).fetch_all(pool).await?;
    rows_valid(&input.rows, &names)?;
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT set_config('ats.actor',$1,true)")
        .bind(actor.to_string())
        .execute(&mut *tx)
        .await?;
    let table = physical(&schema, &table);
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
    fn writes_require_the_canonical_personal_storage_binding() {
        let actor = "owner".parse().unwrap();
        let table = "metrics";
        let path = format!("users/{actor}/tables/{table}");
        assert!(owned_storage(actor, &path, &namespace(actor), table).is_ok());
        assert!(owned_storage(actor, &path, "public", "jobs").is_err());
        assert!(owned_storage(actor, "recruitment/tables/jobs", &namespace(actor), table).is_err());
        assert!(owned_storage(actor, &path, &namespace("other".parse().unwrap()), table).is_err());
        assert!(owned_storage(actor, &path, &namespace(actor), "other").is_err());
    }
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
