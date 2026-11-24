use super::Catalog;
use crate::http::Error;
use sqlx::{PgPool, Postgres, Transaction};

fn invalid(error: anyhow::Error) -> Error {
    eprintln!("Invalid persisted semantic content: {error}");
    Error(
        axum::http::StatusCode::SERVICE_UNAVAILABLE,
        "Semantic definitions are unavailable.".into(),
    )
}

pub async fn load(pool: &PgPool) -> Result<Catalog, Error> {
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT asset_path,source FROM asset_definitions ORDER BY asset_path",
    )
    .fetch_all(pool)
    .await?;
    Catalog::from_sources(rows).map_err(invalid)
}

type Sources = Vec<(String, String)>;
type CacheEntries = std::collections::VecDeque<(Sources, std::sync::Arc<Catalog>)>;

#[derive(Clone, Default)]
pub(crate) struct ParsedCatalogs(std::sync::Arc<std::sync::Mutex<CacheEntries>>);

pub(crate) async fn load_for(
    pool: &PgPool,
    principal: &crate::auth::Principal,
    parsed: &ParsedCatalogs,
) -> Result<std::sync::Arc<Catalog>, Error> {
    let rows = sqlx::query_as::<_, (String, String)>("SELECT asset_path,source FROM asset_definitions WHERE origin='file' OR (owner_issuer=$1 AND owner_subject=$2) ORDER BY asset_path")
        .bind(&principal.iss).bind(&principal.sub).fetch_all(pool).await?;
    let mut entries = parsed.0.lock().expect("parsed catalog cache");
    if let Some((_, catalog)) = entries.iter().find(|(sources, _)| sources == &rows) {
        return Ok(catalog.clone());
    }
    let catalog = std::sync::Arc::new(Catalog::from_sources(rows.clone()).map_err(invalid)?);
    if entries.len() == 8 {
        entries.pop_front();
    }
    entries.push_back((rows, catalog.clone()));
    Ok(catalog)
}

pub async fn load_in(tx: &mut Transaction<'_, Postgres>) -> Result<Catalog, Error> {
    let rows = sqlx::query_as::<_, (String, String)>(
        "SELECT asset_path,source FROM asset_definitions ORDER BY asset_path",
    )
    .fetch_all(&mut **tx)
    .await?;
    Catalog::from_sources(rows).map_err(invalid)
}

pub async fn import(tx: &mut Transaction<'_, Postgres>, catalog: &Catalog) -> anyhow::Result<()> {
    for asset in catalog.assets.values() {
        let changed = sqlx::query("INSERT INTO asset_definitions(asset_path,source,origin) VALUES($1,$2,'file') ON CONFLICT(asset_path) DO UPDATE SET source=EXCLUDED.source,updated_at=now() WHERE asset_definitions.origin='file'")
            .bind(&asset.asset_path).bind(&asset.source).execute(&mut **tx).await?;
        anyhow::ensure!(
            changed.rows_affected() == 1,
            "File asset conflicts with runtime content"
        );
    }
    let paths: Vec<_> = catalog.assets.keys().cloned().collect();
    sqlx::query("DELETE FROM asset_definitions WHERE origin='file' AND NOT (asset_path=ANY($1))")
        .bind(paths)
        .execute(&mut **tx)
        .await?;
    Ok(())
}
