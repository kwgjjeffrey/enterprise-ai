use axum::{Router, http::StatusCode, routing::get};
use sqlx::postgres::PgPoolOptions;
use std::{net::SocketAddr, path::PathBuf};
use tower_http::services::{ServeDir, ServeFile};

mod activity;
mod application;
mod assessment;
mod assets;
mod auth;
mod channel_source;
mod department;
mod http;
mod interview_arrangement;
mod interview_feedback;
mod job;
mod lead;
mod offer;
mod office;
mod pages;
mod resume_evaluation;
mod sql;
mod talent;
mod telemetry;
mod user_tables;
mod video;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let telemetry = telemetry::Telemetry::initialize()?;
    let database_url = std::env::var("DATABASE_URL")?;
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&database_url)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    if std::env::args().any(|arg| arg == "--seed") {
        talent::dao::seed(&pool).await?;
        job::dao::seed(&pool).await?;
        application::dao::seed(&pool).await?;
        lead::dao::seed(&pool).await?;
        return Ok(());
    }

    office::service::initialize_offices(&pool).await?;
    let auth = auth::Auth::load(pool.clone())?;
    let video = video::Video::load(pool.clone())?;
    let assets = assets::Assets::new(pool.clone(), auth.clone())?;
    let resources = Router::new()
        .nest("/pages", pages::routes(assets.clone()))
        .merge(telemetry::routes(telemetry.intake.clone()))
        .merge(video::api::protected(video.clone()))
        .merge(resume_evaluation::tasks::routes(pool.clone())?)
        .merge(interview_arrangement::api::task_routes(pool.clone()))
        .merge(job::api::application_routes(pool.clone()))
        .merge(office::api::routes(pool.clone()))
        .merge(department::api::routes(pool.clone()))
        .merge(channel_source::api::routes(pool.clone()))
        .nest(
            "/applications",
            application::api::routes(pool.clone())
                .merge(activity::api::routes(pool.clone()))
                .merge(resume_evaluation::api::routes(pool.clone()))
                .merge(assessment::api::routes(pool.clone()))
                .merge(interview_arrangement::api::routes(pool.clone()))
                .merge(interview_arrangement::api::minutes_routes(pool.clone()))
                .merge(interview_feedback::api::routes(pool.clone()))
                .merge(offer::api::routes(pool.clone())),
        )
        .nest("/semantics", assets::routes(assets.clone()))
        .nest("/user-tables", user_tables::routes(assets.clone()))
        .nest("/sql", sql::routes(assets))
        .nest("/jobs", job::api::routes(pool.clone()))
        .nest("/leads", lead::api::routes(pool.clone()))
        .nest(
            "/talent",
            talent::api::routes(pool.clone()).merge(lead::api::talent_note_routes(pool.clone())),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            auth.clone(),
            auth::api::require_session,
        ));
    let api = Router::new()
        .merge(resources)
        .nest("/video", video::api::public(video))
        .nest("/auth", auth::api::routes(auth))
        .route("/health", get(|| async { "ok" }))
        .fallback(|| async { StatusCode::NOT_FOUND });
    let mut app = Router::new().nest("/api", api);
    if let Some(path) = std::env::var_os("ATS_FRONTEND_DIR") {
        let path = PathBuf::from(path);
        app = app.fallback_service(
            ServeDir::new(&path).fallback(ServeFile::new(path.join("index.html"))),
        );
    }
    if let Some(path) = std::env::var_os("ATS_PAGE_RUNNER_DIR") {
        let path = PathBuf::from(path);
        app = app
            .nest_service("/page-runner", ServeDir::new(&path))
            .route_service("/pages/{*asset}", ServeFile::new(path.join("index.html")))
            .nest(
                "/page-files",
                Router::new()
                    .fallback_service(ServeDir::new(pages::service_root()))
                    .layer(axum::middleware::from_fn_with_state(
                        pool,
                        pages::ready_files,
                    )),
            );
    }
    app = app
        .layer(tower_http::compression::CompressionLayer::new())
        .layer(axum::middleware::from_fn(telemetry::static_cache))
        .layer(axum::middleware::from_fn(telemetry::http_trace));
    let address: SocketAddr = std::env::var("ATS_SERVER_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:4182".to_owned())
        .parse()?;
    let listener = tokio::net::TcpListener::bind(address).await?;
    println!("ATS server listening on http://{}", listener.local_addr()?);
    axum::serve(listener, app)
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    telemetry.shutdown();
    Ok(())
}
