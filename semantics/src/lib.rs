//! Independent Semantics service: metadata, search projection and invocation resolution.
mod access;
mod auth;
mod browser;
mod config;
mod http;
mod index;
mod invocation;
mod metadata;
use axum::{
    Json, Router, middleware,
    routing::{get, post},
};
use serde_json::json;
use sqlx::postgres::PgPoolOptions;
use std::sync::Arc;
#[derive(Clone)]
pub struct AppState {
    catalog: Arc<metadata::Catalog>,
    access: Option<access::Access>,
    pool: sqlx::PgPool,
    embedding: Option<index::Embedding>,
    targets: Option<Arc<std::collections::BTreeMap<String, String>>>,
}
impl AppState {
    async fn snapshot_for(&self, principal: &auth::Principal) -> Result<Self, http::Error> {
        let mut state = self.clone();
        if self.targets.is_some() {
            let mut catalog = metadata::store::load_for(&self.pool, principal).await?;
            if let Some(access) = &self.access {
                access.restrict(&self.pool, principal, &mut catalog).await?;
            }
            state.catalog = Arc::new(catalog);
        }
        Ok(state)
    }
    async fn snapshot(&self) -> Result<Self, http::Error> {
        let mut state = self.clone();
        if self.targets.is_some() {
            state.catalog = Arc::new(metadata::store::load(&self.pool).await?);
        }
        Ok(state)
    }
}
pub use auth::Principal;

pub struct Embedded {
    pub public: Router,
    pub admin: Router,
    pub listen: String,
}

pub fn validate(config_path: &std::path::Path) -> anyhow::Result<serde_json::Value> {
    let config: config::Config = serde_json::from_slice(&std::fs::read(config_path)?)?;
    let catalog = metadata::Catalog::load(&config.asset_dir)?;
    invocation::extract(&catalog, &config.targets)?;
    Ok(json!({"ok":true,"assets":catalog.assets.len(),"revision":catalog.revision}))
}

pub async fn embed(
    config_path: &std::path::Path,
    database_url: &str,
    shared_database: bool,
) -> anyhow::Result<Embedded> {
    let config: config::Config = serde_json::from_slice(&std::fs::read(config_path)?)?;
    let catalog = Arc::new(metadata::Catalog::load(&config.asset_dir)?);
    invocation::extract(&catalog, &config.targets)?;
    let auth = auth::Auth::load(config.issuers)?;
    let pool = database(database_url, shared_database).await?;
    index::prepare(&pool, config.embedding.as_ref()).await?;
    let catalog = activate_catalog(&pool, &catalog, &config.targets).await?;
    if let Some(embedding) = config.embedding.clone() {
        tokio::spawn(index::embed_pending(pool.clone(), embedding));
    }
    let state = AppState {
        access: config.access.map(access::Access::new),
        catalog,
        pool,
        embedding: config.embedding,
        targets: Some(Arc::new(config.targets)),
    };
    let protected = Router::new()
        .route("/search", get(index::search))
        .route("/view", get(metadata::view))
        .route("/source", get(metadata::source))
        .route("/catalog", get(metadata::catalog))
        .route("/access/check", post(access::check))
        .route("/assets", post(metadata::register))
        .route("/invocations/resolve", post(invocation::resolve))
        .route("/invocations/sql", post(invocation::sql))
        .with_state(state.clone())
        .route_layer(middleware::from_fn_with_state(auth.clone(), auth::require));
    let health_state = state.clone();
    let admin = access::routes().with_state(state.clone());
    let public = Router::new()
        .nest("/v1", protected)
        .nest("/ui", browser::router(state, auth, config.browser_auth)?)
        .route(
            "/health",
            get(move || {
                let state = health_state.clone();
                async move {
                    let state = state.snapshot().await?;
                    Ok::<_, http::Error>(Json(json!({"status":"ok","service":"semantics","version":env!("CARGO_PKG_VERSION"),"revision":state.catalog.revision,"searchMode":if state.embedding.is_some(){"hybrid"}else{"keyword"}})))
                }
            }),
        )
        .fallback_service(browser::static_files())
        ;
    Ok(Embedded {
        public,
        admin,
        listen: config.listen,
    })
}

pub async fn publish(config_path: &std::path::Path, database_url: &str) -> anyhow::Result<()> {
    let config: config::Config = serde_json::from_slice(&std::fs::read(config_path)?)?;
    let catalog = metadata::Catalog::load(&config.asset_dir)?;
    invocation::extract(&catalog, &config.targets)?;
    let pool = database(database_url, true).await?;
    activate_catalog(&pool, &catalog, &config.targets).await?;
    pool.close().await;
    Ok(())
}

async fn activate_catalog(
    pool: &sqlx::PgPool,
    catalog: &metadata::Catalog,
    targets: &std::collections::BTreeMap<String, String>,
) -> anyhow::Result<Arc<metadata::Catalog>> {
    // Search and invocation are derived from the same complete metadata snapshot.
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(8439217)")
        .execute(&mut *tx)
        .await?;
    metadata::store::import(&mut tx, catalog).await?;
    let catalog = Arc::new(
        metadata::store::load_in(&mut tx)
            .await
            .map_err(|e| anyhow::anyhow!(e.1))?,
    );
    let bindings = invocation::extract(&catalog, targets)?;
    index::project(&mut tx, &catalog).await?;
    invocation::project(&mut tx, &catalog, &bindings).await?;
    access::invalidate(&mut tx).await?;
    tx.commit().await?;
    Ok(catalog)
}

pub async fn database(database_url: &str, shared: bool) -> anyhow::Result<sqlx::PgPool> {
    if shared {
        let bootstrap = PgPoolOptions::new()
            .max_connections(1)
            .connect(database_url)
            .await?;
        sqlx::query("CREATE SCHEMA IF NOT EXISTS semantics")
            .execute(&bootstrap)
            .await?;
        bootstrap.close().await;
    }
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .after_connect(move |conn, _| {
            Box::pin(async move {
                if shared {
                    sqlx::query("SET search_path TO semantics, public, pg_catalog")
                        .execute(conn)
                        .await?;
                }
                Ok(())
            })
        })
        .connect(database_url)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    Ok(pool)
}
