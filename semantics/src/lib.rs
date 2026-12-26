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
    parsed_catalogs: metadata::store::ParsedCatalogs,
    access: Option<access::Access>,
    pool: sqlx::PgPool,
    embedding: Option<index::Embedding>,
    targets: Option<Arc<std::collections::BTreeMap<String, String>>>,
}
impl AppState {
    async fn snapshot_for(&self, principal: &auth::Principal) -> Result<Self, http::Error> {
        let mut state = self.clone();
        if self.targets.is_some() {
            let mut catalog =
                metadata::store::load_for(&self.pool, principal, &self.parsed_catalogs).await?;
            if let Some(access) = &self.access {
                access
                    .restrict(&self.pool, principal, Arc::make_mut(&mut catalog))
                    .await?;
            }
            state.catalog = catalog;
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
pub use http::Error as ServiceError;
pub use metadata::runtime::summarize as summarize_asset;

pub struct Embedded {
    pub public: Router,
    pub admin: Router,
    pub native: Router,
    pub listen: String,
    pub service: Service,
}

#[derive(Clone)]
pub struct Service {
    state: AppState,
    auth: auth::Auth,
}

impl Service {
    pub fn access_admin(&self, issuer: &str, subject: &str) -> bool {
        self.state
            .access
            .as_ref()
            .is_some_and(|access| access.is_admin(issuer, subject))
    }

    pub async fn access_role_ids(
        &self,
        issuer: &str,
        subject: &str,
    ) -> Result<Vec<String>, http::Error> {
        if !self.access_admin(issuer, subject) {
            return Err(http::Error(
                axum::http::StatusCode::FORBIDDEN,
                "Permission administration is restricted.".into(),
            ));
        }
        Ok(
            sqlx::query_scalar("SELECT id FROM access_roles ORDER BY id")
                .fetch_all(&self.state.pool)
                .await?,
        )
    }

    pub async fn catalog(
        &self,
        principal: Principal,
        tables_only: bool,
    ) -> Result<serde_json::Value, http::Error> {
        let p = self.auth.restrict_trusted(principal)?;
        metadata::catalog(
            axum::extract::State(self.state.clone()),
            axum::Extension(p),
            axum::extract::Query(metadata::Filter {
                kind: tables_only.then(|| "table".into()),
            }),
        )
        .await
        .map(|Json(value)| value)
    }

    pub async fn workspace(
        &self,
        principal: Principal,
        path: Option<&str>,
    ) -> Result<serde_json::Value, http::Error> {
        let principal = self.auth.restrict_trusted(principal)?;
        metadata::runtime::workspace(&self.state, &principal, path).await
    }

    pub async fn register(
        &self,
        principal: Principal,
        input: serde_json::Value,
    ) -> Result<serde_json::Value, http::Error> {
        let p = self.auth.restrict_trusted(principal)?;
        let input = serde_json::from_value::<metadata::Registration>(input)
            .map_err(|e| http::Error::invalid(e.to_string()))?;
        metadata::register(
            axum::extract::State(self.state.clone()),
            axum::Extension(p),
            Json(input),
        )
        .await
        .map(|Json(value)| value)
    }

    pub async fn resolve(
        &self,
        principal: Principal,
        input: serde_json::Value,
    ) -> Result<serde_json::Value, http::Error> {
        let p = self.auth.restrict_trusted(principal)?;
        let input =
            serde_json::from_value(input).map_err(|e| http::Error::invalid(e.to_string()))?;
        invocation::resolve(
            axum::extract::State(self.state.clone()),
            axum::Extension(p),
            Json(input),
        )
        .await
        .map(|Json(value)| value)
    }

    pub async fn page_access(
        &self,
        principal: Principal,
        uri: &str,
    ) -> Result<access::PageDecision, http::Error> {
        let p = self.auth.restrict_trusted(principal)?;
        access::decision(&self.state, &p, "recruitment", "PAGE", uri, true).await
    }

    /// Same access check as individual GETs, sharing a single binding snapshot.
    pub async fn allowed_reads(
        &self,
        principal: Principal,
        paths: &[&str],
    ) -> Result<Vec<bool>, http::Error> {
        if paths.len() > 64
            || paths
                .iter()
                .any(|s| !s.starts_with('/') || s.contains(['?', '#']) || s.len() > 512)
        {
            return Err(http::Error::invalid("Invalid read paths."));
        }
        let p = self.auth.restrict_trusted(principal)?;
        access::allowed_reads(&self.state, &p, "recruitment", paths).await
    }

    pub async fn allows(
        &self,
        principal: Principal,
        method: &str,
        uri: &str,
    ) -> Result<bool, http::Error> {
        let p = self.auth.restrict_trusted(principal)?;
        access::allows(&self.state, &p, "recruitment", method, uri).await
    }
}

pub fn validate(config_path: &std::path::Path) -> anyhow::Result<serde_json::Value> {
    let config: config::Config = serde_json::from_slice(&std::fs::read(config_path)?)?;
    let catalog = metadata::Catalog::load(&config.asset_dir)?;
    invocation::extract(&catalog, &config.targets)?;
    Ok(json!({"ok":true,"assets":catalog.assets.len(),"revision":catalog.revision}))
}

pub async fn embed(config_path: &std::path::Path, database_url: &str) -> anyhow::Result<Embedded> {
    let config: config::Config = serde_json::from_slice(&std::fs::read(config_path)?)?;
    let catalog = Arc::new(metadata::Catalog::load(&config.asset_dir)?);
    invocation::extract(&catalog, &config.targets)?;
    let auth = auth::Auth::load(config.issuers)?;
    let pool = database(database_url).await?;
    index::prepare(&pool, config.embedding.as_ref()).await?;
    let catalog = activate_catalog(&pool, &catalog, &config.targets).await?;
    if let Some(embedding) = config.embedding.clone() {
        tokio::spawn(index::embed_pending(pool.clone(), embedding));
    }
    let state = AppState {
        parsed_catalogs: Default::default(),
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
        .route_layer(middleware::from_fn_with_state(auth.clone(), auth::require))
        .route(
            "/health",
            get(|| async { Json(json!({"service":"semantics","status":"ok"})) }),
        );
    let service = Service {
        state: state.clone(),
        auth: auth.clone(),
    };
    let health_state = state.clone();
    let admin = access::routes().with_state(state.clone());
    let public = Router::new()
        .nest("/v1", protected.clone())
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
        native: protected,
        listen: config.listen,
        service,
    })
}

pub async fn publish(config_path: &std::path::Path, database_url: &str) -> anyhow::Result<()> {
    let config: config::Config = serde_json::from_slice(&std::fs::read(config_path)?)?;
    let catalog = metadata::Catalog::load(&config.asset_dir)?;
    invocation::extract(&catalog, &config.targets)?;
    let pool = database(database_url).await?;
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

async fn database(database_url: &str) -> anyhow::Result<sqlx::PgPool> {
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(database_url)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    Ok(pool)
}
