use axum::{Router, http::StatusCode, routing::get};
use sqlx::postgres::PgPoolOptions;
use std::{net::SocketAddr, path::PathBuf};
use tower_http::services::{ServeDir, ServeFile};

mod activity;
mod agent_apps;
mod application;
mod assessment;
mod assets;
mod auth;
mod calendar;
mod channel_source;
mod department;
mod documents;
mod http;
mod interview_arrangement;
mod interview_feedback;
mod job;
mod lead;
mod messages;
mod objects;
mod offer;
mod office;
mod pages;
mod people;
mod realtime;
mod resume_evaluation;
mod sheets;
mod sql;
mod talent;
mod task_lists;
mod telemetry;
mod user_tables;
mod video;
mod workspace;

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

fn main() -> anyhow::Result<()> {
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--calculate-sheet")) {
        return sheets::calculator::worker();
    }
    serve()
}

#[tokio::main]
async fn serve() -> anyhow::Result<()> {
    let telemetry = telemetry::Telemetry::initialize()?;
    let database_url = std::env::var("DATABASE_URL")?;
    let pool = PgPoolOptions::new()
        .max_connections(10)
        .connect(&database_url)
        .await?;
    sqlx::migrate!().run(&pool).await?;
    if let Some(path) = std::env::args()
        .skip_while(|arg| arg != "--publish-semantics")
        .nth(1)
    {
        semantics_service::publish(
            std::path::Path::new(&path),
            &std::env::var("SEMANTICS_DATABASE_URL")?,
        )
        .await?;
        return Ok(());
    }
    if std::env::args().any(|arg| arg == "--migrate-only") {
        return Ok(());
    }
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
    let mut assets = assets::Assets::new(pool.clone(), auth.clone())?;
    let embedded = if let Some(config) = std::env::var_os("ATS_EMBEDDED_SEMANTICS_CONFIG") {
        let module = semantics_service::embed(
            std::path::Path::new(&config),
            &std::env::var("SEMANTICS_DATABASE_URL")?,
        )
        .await?;
        assets.embedded = Some(module.service.clone());
        Some(module)
    } else {
        None
    };
    let admin = embedded
        .as_ref()
        .map(|module| assets::admin(module.admin.clone(), assets.application_origin()))
        .unwrap_or_default();
    let office_apps = Router::new()
        .merge(realtime::routes(&database_url, auth.clone()))
        .merge(workspace::routes(assets.clone()))
        .nest("/people", people::api::routes(assets.clone()))
        .nest("/messages", messages::api::routes(assets.clone()))
        .nest("/objects", objects::api::routes(assets.clone()))
        .nest("/docs", documents::api::routes(pool.clone()))
        .nest("/sheets", sheets::api::routes(pool.clone()))
        .nest("/task-lists", task_lists::api::routes(pool.clone()))
        .nest("/calendar", calendar::api::routes(pool.clone()))
        .route_layer(axum::middleware::from_fn(realtime::require_actor));
    let resources = Router::new()
        .merge(office_apps)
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
        .nest("/semantics", assets::routes(assets.clone()).merge(admin))
        .nest("/user-tables", user_tables::routes(assets.clone()))
        .nest("/sql", sql::routes(assets.clone()))
        .nest("/jobs", job::api::routes(pool.clone()))
        .nest("/leads", lead::api::routes(pool.clone()))
        .nest(
            "/talent",
            talent::api::routes(pool.clone())?.merge(lead::api::talent_note_routes(pool.clone())),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            assets.clone(),
            assets::enforce,
        ))
        .route_layer(axum::middleware::from_fn_with_state(
            auth.clone(),
            auth::api::require_session,
        ));
    let page_targets = Router::new().nest("/api", resources.clone());
    let page_routes = Router::new()
        .nest("/pages", pages::routes(assets.clone(), page_targets))
        .nest(
            "/agent-apps",
            agent_apps::routes(assets.clone())
                .route_layer(axum::middleware::from_fn(realtime::require_actor)),
        )
        .route_layer(axum::middleware::from_fn_with_state(
            assets.clone(),
            assets::enforce,
        ))
        .route_layer(axum::middleware::from_fn_with_state(
            auth.clone(),
            auth::api::require_session,
        ));
    let api = Router::new()
        .merge(resources)
        .merge(page_routes)
        .merge(agent_apps::downloads())
        .nest("/video", video::api::public(video))
        .nest("/auth", auth::api::routes(auth, assets))
        .route("/health", get(|| async { "ok" }))
        .fallback(|| async { StatusCode::NOT_FOUND });
    let mut app = Router::new().nest("/api", api);
    if let Some(module) = &embedded {
        app = app.nest("/v1", module.native.clone());
    }
    if let Some(path) = std::env::var_os("ATS_FRONTEND_DIR") {
        let path = PathBuf::from(path);
        let entry = workspace::bootstrap::Entry {
            api: app.clone(),
            index: path.join("index.html"),
        };
        let web = axum::middleware::from_fn_with_state(entry, workspace::bootstrap::docs);
        let files = ServeDir::new(&path).fallback(ServeFile::new(path.join("index.html")));
        app = app.fallback_service(tower::ServiceBuilder::new().layer(web).service(files));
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
    app = app.layer(axum::middleware::from_fn(auth::trace_preview::scope));
    app = app.layer(axum::middleware::from_fn(upgrade_guard));
    let address: SocketAddr = std::env::var("ATS_SERVER_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:4182".to_owned())
        .parse()?;
    let _semantics_listener = if let Some(module) = embedded {
        let listener = tokio::net::TcpListener::bind(&module.listen).await?;
        Some(tokio::spawn(async move {
            axum::serve(listener, module.public).await
        }))
    } else {
        None
    };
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
