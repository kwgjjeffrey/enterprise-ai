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
    let config = std::path::PathBuf::from(std::env::var("SEMANTICS_CONFIG")?);
    if std::env::args().any(|arg| arg == "--validate") {
        println!("{}", semantics_service::validate(&config)?);
        return Ok(());
    }
    let embedded =
        semantics_service::embed(&config, &std::env::var("SEMANTICS_DATABASE_URL")?, false).await?;
    let listener = tokio::net::TcpListener::bind(&embedded.listen).await?;
    println!("Semantics listening on {}", listener.local_addr()?);
    axum::serve(
        listener,
        embedded
            .public
            .layer(axum::middleware::from_fn(upgrade_guard)),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    Ok(())
}
