use axum::{
    Json, Router,
    extract::{
        Query, State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post},
};
use std::io::ErrorKind;

mod agent_apps;
mod agent_context;
mod artifacts;
mod broker;
mod builder;
mod channel;
mod chat;
mod chat_input;
mod codex;
mod extensions;
mod harness;
mod items;
mod local_paths;
mod network;
mod object_view;
mod pages;
mod reference_history;
mod runtime;
mod sql_trace;
mod store;

#[tokio::main(worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--local-extension") {
        return extensions::cli();
    }
    if std::env::args().nth(1).as_deref() == Some("--probe-agent") {
        let agent = std::env::args()
            .nth(2)
            .ok_or_else(|| anyhow::anyhow!("Expected provider name"))?;
        let result = harness::probe(&agent, std::env::args().any(|a| a == "--send-hello")).await;
        harness::orca::shutdown().await;
        return result;
    }
    if std::env::args().nth(1).as_deref() == Some("--pick-local-path") {
        return local_paths::helper(std::env::args().nth(2).as_deref());
    }
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("recruitment-daemon {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    anyhow::ensure!(
        runtime::skill_dir().join("SKILL.md").is_file(),
        "Install Recruitment Superpower before starting its runtime"
    );
    tokio::fs::create_dir_all(artifacts::output_dir()).await?;
    let sql_tracer = sql_trace::initialize()?;
    let port = std::env::var("ATS_DAEMON_PORT").map_or(Ok(4184), |port| port.parse::<u16>())?;
    let origin =
        std::env::var("ATS_WEB_ORIGIN").unwrap_or_else(|_| "http://127.0.0.1:4183".to_owned());
    let address = ("127.0.0.1", port);
    let listener = tokio::net::TcpListener::bind(address)
        .await
        .map_err(|error| {
            if error.kind() == ErrorKind::AddrInUse {
                anyhow::Error::from(error).context(format!(
                    "ATS daemon cannot listen on 127.0.0.1:{port}. Stop the process using that port and run this command again"
                ))
            } else {
                error.into()
            }
        })?;
    println!(
        "ATS daemon listening on http://{} for {}",
        listener.local_addr()?,
        origin
    );
    let mut random = [0; 16];
    use ring::rand::SecureRandom;
    ring::rand::SystemRandom::new()
        .fill(&mut random)
        .map_err(|_| anyhow::anyhow!("Could not identify the runtime instance"))?;
    let identity = serde_json::json!({
        "service":"recruitment-superpower","pid":std::process::id(),
        "instance":base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, random),
        "port":listener.local_addr()?.port(),"origin":origin,
        "protocolVersion":2,"localExtensions":1,
        "runtimeVersion":env!("CARGO_PKG_VERSION"),"skillVersion":runtime::skill_version()
    });
    let discovery = runtime::home().join("runtime.json");
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .truncate(true)
        .write(true)
        .mode(0o600)
        .open(discovery)?;
    file.write_all(identity.to_string().as_bytes())?;
    let broker = broker::Broker::new(origin.clone(), port)?;
    tokio::spawn(extensions::schedule(broker.clone()));
    let router = Router::new()
        .route("/api/status", get(status))
        .route("/api/runtime", get(runtime_info))
        .route("/api/chat", get(chat))
        .route("/api/pages", get(pages_socket))
        .route("/api/agent-apps/local", get(extensions::connect))
        .route("/api/agent-apps", get(agent_apps::preview))
        .route("/api/execute", post(execute))
        .route("/api/auth/callback", get(callback))
        .with_state(AppState {
            origin,
            identity,
            broker: broker.clone(),
        });
    axum::serve(listener, router)
        .with_graceful_shutdown(async move {
            let mut terminate =
                tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                    .expect("signal");
            tokio::select! {_=tokio::signal::ctrl_c()=>{},_=terminate.recv()=>{}}
            let _ = broker.shutdown.send(());
        })
        .await?;
    harness::orca::shutdown().await;
    if let Some(tracer) = sql_tracer {
        let _ = tracer.shutdown();
    }
    Ok(())
}
async fn pages_socket(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    if !accepts_origin(&headers, &state.origin) {
        return StatusCode::FORBIDDEN.into_response();
    }
    let Some(asset) = query
        .get("asset_path")
        .filter(|v| v.starts_with("users/") && v.len() < 240)
        .cloned()
    else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let id = query
        .get("tabId")
        .cloned()
        .unwrap_or_else(|| broker::random().expect("random"));
    let user = query.get("userId").cloned();
    upgrade
        .max_message_size(2 * 1024 * 1024)
        .on_upgrade(move |socket| pages::run(socket, state.broker, id, asset, user))
        .into_response()
}

#[derive(Clone)]
struct AppState {
    origin: String,
    identity: serde_json::Value,
    broker: std::sync::Arc<broker::Broker>,
}

async fn status(State(state): State<AppState>, headers: HeaderMap) -> impl IntoResponse {
    // The launcher verifies the daemon and the requested origin without starting Codex.
    let status = if accepts_origin(&headers, &state.origin) {
        StatusCode::OK
    } else {
        StatusCode::FORBIDDEN
    };
    (status, "ats-daemon/1")
}

async fn runtime_info(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> axum::response::Response {
    if !accepts_origin(&headers, &state.origin) {
        return StatusCode::FORBIDDEN.into_response();
    }
    axum::Json(state.identity).into_response()
}

async fn chat(
    State(state): State<AppState>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    // The daemon is a user-local bridge. Other websites cannot open its chat socket.
    if !accepts_origin(&headers, &state.origin) {
        return StatusCode::FORBIDDEN.into_response();
    }

    let tab_id = query
        .get("tabId")
        .filter(|v| v.len() == 36 && v.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-'))
        .cloned()
        .unwrap_or_else(|| broker::random().expect("random"));
    let agent = query
        .get("agent")
        .cloned()
        .unwrap_or_else(|| "codex".into());
    if !matches!(agent.as_str(), "codex" | "myflicker" | "workbuddy" | "orca") {
        return StatusCode::BAD_REQUEST.into_response();
    }
    upgrade
        .max_message_size(chat_input::MAX_MESSAGE_BYTES)
        .max_frame_size(chat_input::MAX_MESSAGE_BYTES)
        .on_upgrade(move |socket| session(socket, state.broker, tab_id, agent))
}

fn accepts_origin(headers: &HeaderMap, origin: &str) -> bool {
    headers.get("origin").and_then(|value| value.to_str().ok()) == Some(origin)
}

async fn session(
    mut socket: WebSocket,
    broker: std::sync::Arc<broker::Broker>,
    tab_id: String,
    agent: String,
) {
    if let Err(error) = chat::run(&mut socket, broker, tab_id, &agent).await {
        eprintln!("{error:#}");
        let _ = socket
            .send(Message::Text(
                serde_json::json!({"type":"error","message":format!("{error:#}")})
                    .to_string()
                    .into(),
            ))
            .await;
    }
}

async fn execute(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(request): Json<serde_json::Value>,
) -> axum::response::Response {
    let bearer = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("");
    let expected = format!("Bearer {}", state.broker.local_token);
    if bearer != expected
        || (headers.contains_key("origin") && !accepts_origin(&headers, &state.origin))
    {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    Json(
        state
            .broker
            .execute(
                request["action"].clone(),
                broker::Context {
                    tab: request["tabId"].as_str().map(str::to_owned),
                    user: request["userId"].as_str().map(str::to_owned),
                    ..Default::default()
                },
            )
            .await,
    )
    .into_response()
}
async fn callback(
    State(state): State<AppState>,
    Query(query): Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    let result = match (query.get("state"), query.get("code")) {
        (Some(key), Some(code)) => state.broker.callback(key, code).await,
        _ => Err(anyhow::anyhow!("Authorization response is incomplete")),
    };
    match result {
        Ok(())=>axum::response::Html("<html><meta name=viewport content='width=device-width'><title>Agent connected</title><body style='font:16px system-ui;max-width:36rem;margin:15vh auto;padding:2rem'><h1>Local agent connected</h1><p>You can return to your recruiting application.</p></body></html>").into_response(),
        Err(_)=>(StatusCode::BAD_REQUEST,"Authorization could not be completed. Return to the application and try again.").into_response()
    }
}
