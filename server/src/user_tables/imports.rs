use super::service::{self, Column, Create};
use crate::{assets::Assets, auth::AssetAccess, http::ApiError};
use axum::{
    Extension, Json,
    extract::{Path, State},
    http::HeaderMap,
};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

pub(super) struct ImportStart {
    pub key: Uuid,
    pub expected_rows: i64,
    pub source_name: String,
    pub source_sha256: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Begin {
    name: String,
    #[serde(default)]
    description: String,
    columns: Vec<Column>,
    import_key: Uuid,
    expected_rows: i64,
    source_name: String,
    source_sha256: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Batch {
    index: i32,
    rows: Vec<Value>,
}

pub(super) async fn begin(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Json(input): Json<Begin>,
) -> Result<Json<Value>, ApiError> {
    if input.expected_rows < 0
        || input.source_name.is_empty()
        || input.source_name.chars().count() > 255
        || input.source_sha256.len() != 64
        || !input.source_sha256.bytes().all(|c| c.is_ascii_hexdigit())
    {
        return Err(ApiError::Invalid(
            "Supply a source file name, SHA-256 and nonnegative expected row count.".into(),
        ));
    }
    service::create(
        &state,
        actor,
        &access,
        &headers,
        Create {
            name: input.name,
            description: input.description,
            columns: input.columns,
            rows: vec![],
            import: Some(ImportStart {
                key: input.import_key,
                expected_rows: input.expected_rows,
                source_name: input.source_name,
                source_sha256: input.source_sha256,
            }),
        },
    )
    .await
    .map(Json)
}
pub(super) async fn batch(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
    Json(input): Json<Batch>,
) -> Result<Json<Value>, ApiError> {
    if input.index < 0 {
        return Err(ApiError::Invalid("Use a nonnegative batch index.".into()));
    }
    let mut tx = state.pool.begin().await?;
    let(path,schema,table,importing,source,expected,imported):(String,String,String,bool,Option<String>,Option<i64>,i64)=sqlx::query_as("SELECT asset_path,physical_schema,physical_table,importing,pending_source,expected_rows,imported_rows FROM user_tables WHERE id=$1 AND owner_id=$2 FOR UPDATE")
        .bind(id).bind(actor).fetch_optional(&mut *tx).await?.ok_or(ApiError::NotFound("Import not found."))?;
    service::owned_storage(actor, &path, &schema, &table)?;
    if !access.permits(&[path]) {
        return Err(ApiError::Forbidden(
            "This credential cannot write this import.",
        ));
    }
    let fingerprint = format!(
        "{:x}",
        Sha256::digest(json!(input.rows).to_string().as_bytes())
    );
    let prior:Option<(String,i64)>=sqlx::query_as("SELECT fingerprint,inserted_rows FROM user_table_import_batches WHERE table_id=$1 AND batch_index=$2")
        .bind(id).bind(input.index).fetch_optional(&mut *tx).await?;
    if let Some((hash, inserted)) = prior {
        if hash != fingerprint {
            return Err(ApiError::Conflict(
                "This batch index already contains different data.",
            ));
        }
        return Ok(Json(
            json!({"insertedRows":inserted,"importedRows":imported,"replayed":true}),
        ));
    }
    if !importing {
        return Err(ApiError::Conflict("This import is already finalized."));
    }
    let next: i32 = sqlx::query_scalar(
        "SELECT count(*)::integer FROM user_table_import_batches WHERE table_id=$1",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;
    if next != input.index {
        return Err(ApiError::Conflict(
            "Send batches in order, starting at index zero.",
        ));
    }
    if imported + input.rows.len() as i64 > expected.unwrap_or(0) {
        return Err(ApiError::Invalid(
            "This batch exceeds the declared source row count.".into(),
        ));
    }
    let source: Value = serde_json::from_str(
        source
            .as_deref()
            .ok_or(ApiError::Unavailable("Import definition is missing."))?,
    )
    .map_err(|_| ApiError::Unavailable("Invalid import definition."))?;
    let names = source["columns"]
        .as_array()
        .ok_or(ApiError::Unavailable("Invalid import columns."))?
        .iter()
        .map(|c| c["name"].as_str().unwrap_or("").to_owned())
        .collect::<Vec<_>>();
    service::rows_valid(&input.rows, &names)?;
    sqlx::query("SELECT set_config('ats.actor',$1,true)")
        .bind(actor.to_string())
        .execute(&mut *tx)
        .await?;
    let table = service::physical(&schema, &table);
    let inserted = if input.rows.is_empty() {
        0
    } else {
        sqlx::query(&format!(
            "INSERT INTO {table} SELECT * FROM jsonb_populate_recordset(NULL::{table},$1::jsonb)"
        ))
        .bind(json!(input.rows))
        .execute(&mut *tx)
        .await
        .map_err(service::import_error)?
        .rows_affected() as i64
    };
    sqlx::query("INSERT INTO user_table_import_batches(table_id,batch_index,fingerprint,inserted_rows) VALUES($1,$2,$3,$4)")
        .bind(id).bind(input.index).bind(fingerprint).bind(inserted).execute(&mut *tx).await?;
    sqlx::query("UPDATE user_tables SET imported_rows=imported_rows+$2 WHERE id=$1")
        .bind(id)
        .bind(inserted)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(
        json!({"insertedRows":inserted,"importedRows":imported+inserted,"replayed":false}),
    ))
}
pub(super) async fn complete(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let mut tx = state.pool.begin().await?;
    let(path,schema,table,importing,expected,imported):(String,String,String,bool,Option<i64>,i64)=sqlx::query_as("SELECT asset_path,physical_schema,physical_table,importing,expected_rows,imported_rows FROM user_tables WHERE id=$1 AND owner_id=$2 AND import_key IS NOT NULL FOR UPDATE")
        .bind(id).bind(actor).fetch_optional(&mut *tx).await?.ok_or(ApiError::NotFound("Import not found."))?;
    service::owned_storage(actor, &path, &schema, &table)?;
    if !access.permits(&[path]) {
        return Err(ApiError::Forbidden(
            "This credential cannot complete this import.",
        ));
    }
    if importing {
        if expected != Some(imported) {
            return Err(ApiError::Conflict(
                "The source is not fully imported. Send all batches before completing it.",
            ));
        }
        sqlx::query("UPDATE user_tables SET importing=false WHERE id=$1")
            .bind(id)
            .execute(&mut *tx)
            .await?;
    }
    tx.commit().await?;
    let mut result = service::register(&state, actor, id, &headers).await?;
    result["importedRows"] = json!(imported);
    Ok(Json(result))
}
pub(super) async fn cancel(
    State(state): State<Assets>,
    Extension(actor): Extension<crate::auth::UserId>,
    Extension(access): Extension<AssetAccess>,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, ApiError> {
    let mut tx = state.pool.begin().await?;
    let(path,schema,table):(String,String,String)=sqlx::query_as("SELECT asset_path,physical_schema,physical_table FROM user_tables WHERE id=$1 AND owner_id=$2 AND importing FOR UPDATE")
        .bind(id).bind(actor).fetch_optional(&mut *tx).await?.ok_or(ApiError::NotFound("An unfinished import was not found."))?;
    service::owned_storage(actor, &path, &schema, &table)?;
    if !access.permits(&[path]) {
        return Err(ApiError::Forbidden(
            "This credential cannot cancel this import.",
        ));
    }
    sqlx::query(&format!(
        "DROP TABLE {}",
        service::physical(&schema, &table)
    ))
    .execute(&mut *tx)
    .await?;
    sqlx::query("DELETE FROM user_tables WHERE id=$1")
        .bind(id)
        .execute(&mut *tx)
        .await?;
    tx.commit().await?;
    Ok(Json(json!({"id":id,"status":"cancelled"})))
}
