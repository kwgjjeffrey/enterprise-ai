//! Only the metadata publisher writes this projection; consumers cannot maintain mappings separately.
use crate::{http::Error, metadata::Catalog};
use serde_json::Value;
use sqlx::{PgPool, Postgres, Transaction};
use std::collections::BTreeMap;

pub async fn replace(
    tx: &mut Transaction<'_, Postgres>,
    catalog: &Catalog,
    definitions: &BTreeMap<String, Value>,
) -> anyhow::Result<()> {
    for (path, definition) in definitions {
        sqlx::query("INSERT INTO invocation_bindings(asset_path,kind,definition,revision) VALUES($1,$2,$3,$4) ON CONFLICT(asset_path) DO UPDATE SET kind=EXCLUDED.kind,definition=EXCLUDED.definition,revision=EXCLUDED.revision")
            .bind(path).bind(definition["kind"].as_str()).bind(definition).bind(&catalog.revision).execute(&mut **tx).await?;
    }
    sqlx::query("DELETE FROM invocation_bindings WHERE revision<>$1")
        .bind(&catalog.revision)
        .execute(&mut **tx)
        .await?;
    Ok(())
}

pub async fn get(pool: &PgPool, path: &str, revision: &str) -> Result<Value, Error> {
    sqlx::query_scalar(
        "SELECT definition FROM invocation_bindings WHERE asset_path=$1 AND revision=$2",
    )
    .bind(path)
    .bind(revision)
    .fetch_optional(pool)
    .await?
    .ok_or_else(|| {
        Error(
            axum::http::StatusCode::SERVICE_UNAVAILABLE,
            "The invocation projection is unavailable for the active metadata revision.".into(),
        )
    })
}

pub async fn tables(
    pool: &PgPool,
    paths: &[String],
    revision: &str,
) -> Result<BTreeMap<String, Value>, Error> {
    let rows:Vec<(String,Value)>=sqlx::query_as("SELECT asset_path,definition FROM invocation_bindings WHERE asset_path=ANY($1) AND kind='sql' AND revision=$2")
        .bind(paths).bind(revision).fetch_all(pool).await?;
    Ok(rows.into_iter().collect())
}
