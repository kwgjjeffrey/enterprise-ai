//! Independent Semantics service: metadata, search projection and invocation resolution.
mod auth;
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
use std::{collections::BTreeMap, sync::Arc};
#[derive(Clone)]
pub struct AppState {
    catalog: Arc<metadata::Catalog>,
    pool: sqlx::PgPool,
    embedding: Option<index::Embedding>,
}
#[tokio::main(worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    let args: Vec<String> = std::env::args().collect();
    if args.get(1).is_some_and(|v| v == "export-pages") {
        anyhow::ensure!(
            args.len() == 4,
            "Usage: semantics-service export-pages ASSET_DIR OUTPUT_JSON"
        );
        let catalog = metadata::Catalog::load(std::path::Path::new(&args[2]))?;
        let mut pages = BTreeMap::new();
        for a in catalog
            .assets
            .values()
            .filter(|a| a.document["type"] == "page")
        {
            let mut views = BTreeMap::new();
            for v in a.document["views"].as_array().expect("validated views") {
                views.insert(v["view"].as_str().expect("view"),json!({"route":a.document["invocation"]["route"],"params":v["params"]["properties"],"returns":v["returns"]}));
            }
            pages.insert(a.asset_path.clone(),json!({"asset_path":a.asset_path,"type":"page","name":a.document["display_name"],"description":a.document["description"],"default_view":a.document["default_view"],"handler":a.document["invocation"]["handler"],"views":views}));
        }
        let out = std::path::Path::new(&args[3]);
        if let Some(parent) = out.parent() {
            std::fs::create_dir_all(parent)?;
        }
        std::fs::write(out, serde_json::to_string_pretty(&pages)? + "\n")?;
        return Ok(());
    }
    let config: config::Config =
        serde_json::from_slice(&std::fs::read(std::env::var("SEMANTICS_CONFIG")?)?)?;
    let catalog = Arc::new(metadata::Catalog::load(&config.asset_dir)?);
    let bindings = invocation::extract(&catalog, &config.targets)?;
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
    index::project(&mut tx, &catalog).await?;
    invocation::project(&mut tx, &catalog, &bindings).await?;
    tx.commit().await?;
    if let Some(embedding) = config.embedding.clone() {
        tokio::spawn(index::embed_pending(pool.clone(), embedding));
    }
    let state = AppState {
        catalog,
        pool,
        embedding: config.embedding,
    };
    let protected = Router::new()
        .route("/search", get(index::search))
        .route("/view", get(metadata::view))
        .route("/invocations/resolve", post(invocation::resolve))
        .route("/invocations/sql", post(invocation::sql))
        .with_state(state.clone())
        .route_layer(middleware::from_fn_with_state(auth, auth::require));
    let readiness = json!({"status":"ok","service":"semantics","version":env!("CARGO_PKG_VERSION"),"revision":state.catalog.revision,"searchMode":if state.embedding.is_some(){"hybrid"}else{"keyword"}});
    let app = Router::new()
        .nest("/v1", protected)
        .route(
            "/health",
            get(move || {
                let readiness = readiness.clone();
                async move { Json(readiness) }
            }),
        )
        .route(
            "/",
            get(|| async {
                Json(json!({"service":"semantics","api":"/v1","authentication":"Bearer JWT"}))
            }),
        );
    let listener = tokio::net::TcpListener::bind(&config.listen).await?;
    println!("Semantics listening on {}", listener.local_addr()?);
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
