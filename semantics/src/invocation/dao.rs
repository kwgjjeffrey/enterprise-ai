//! Only the metadata publisher writes this projection; consumers cannot maintain mappings separately.
use crate::metadata::Catalog;
use serde_json::Value;
use sqlx::{Postgres, Transaction};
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
