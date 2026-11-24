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
// An operator-owned flag closes the cross-database cutover until both services
// pass readiness. Unauthenticated GET probes remain available; writes never do.
async fn upgrade_guard(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> axum::response::Response {
    let health = matches!(request.uri().path(), "/api/health" | "/health");
    let probe = request.method() == axum::http::Method::GET
        && matches!(
            request.uri().path(),
            "/api/talent" | "/v1/search" | "/" | "/ui/api/view"
        )
        && !request.headers().contains_key("cookie")
        && !request.headers().contains_key("authorization");
    if !health
        && !probe
        && std::env::var_os("SERVICE_UPGRADE_GUARD")
            .is_some_and(|path| std::path::Path::new(&path).exists())
    {
        return axum::response::IntoResponse::into_response(
            axum::http::StatusCode::SERVICE_UNAVAILABLE,
        );
    }
    next.run(request).await
}

#[tokio::main(worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    let config: config::Config =
        serde_json::from_slice(&std::fs::read(std::env::var("SEMANTICS_CONFIG")?)?)?;
    let catalog = Arc::new(metadata::Catalog::load(&config.asset_dir)?);
    invocation::extract(&catalog, &config.targets)?;
    if std::env::args().any(|a| a == "--validate") {
        println!(
            "{}",
            json!({"ok":true,"assets":catalog.assets.len(),"revision":catalog.revision})
        );
        return Ok(());
    }
    let auth = auth::Auth::load(config.issuers)?;
    let pool = PgPoolOptions::new()
        .max_connections(5)
        .connect(&std::env::var("SEMANTICS_DATABASE_URL")?)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    index::prepare(&pool, config.embedding.as_ref()).await?;
    // Search and invocation are derived from the same complete metadata snapshot.
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(8439217)")
        .execute(&mut *tx)
        .await?;
    metadata::store::import(&mut tx, &catalog).await?;
    let catalog = Arc::new(
        metadata::store::load_in(&mut tx)
            .await
            .map_err(|e| anyhow::anyhow!(e.1))?,
    );
    let bindings = invocation::extract(&catalog, &config.targets)?;
    index::project(&mut tx, &catalog).await?;
    invocation::project(&mut tx, &catalog, &bindings).await?;
    access::invalidate(&mut tx).await?;
    tx.commit().await?;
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
    let app = Router::new()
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
        .layer(axum::middleware::from_fn(upgrade_guard));
    let listener = tokio::net::TcpListener::bind(&config.listen).await?;
    println!("Semantics listening on {}", listener.local_addr()?);
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
