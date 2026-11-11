use axum::{
    Router,
    extract::{
        State,
        ws::{Message, WebSocket, WebSocketUpgrade},
    },
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::get,
};
use std::io::ErrorKind;

mod artifacts;
mod codex;
mod items;
mod page;
mod runtime;

#[tokio::main(worker_threads = 2)]
async fn main() -> anyhow::Result<()> {
    if std::env::args().nth(1).as_deref() == Some("--version") {
        println!("recruitment-daemon {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    anyhow::ensure!(
        runtime::skill_dir().join("SKILL.md").is_file(),
        "Install Recruitment Superpower before starting its runtime"
    );
    tokio::fs::create_dir_all(artifacts::output_dir()).await?;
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
    let router = Router::new()
        .route("/api/status", get(status))
        .route("/api/runtime", get(runtime_info))
        .route("/api/chat", get(chat))
        .with_state(AppState { origin, identity });
    axum::serve(listener, router).await?;
    Ok(())
}

#[derive(Clone)]
struct AppState {
    origin: String,
    identity: serde_json::Value,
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
) -> impl IntoResponse {
    // The daemon is a user-local bridge. Other websites cannot open its chat socket.
    if !accepts_origin(&headers, &state.origin) {
        return StatusCode::FORBIDDEN.into_response();
    }

    upgrade.max_message_size(64 * 1024).on_upgrade(session)
}

fn accepts_origin(headers: &HeaderMap, origin: &str) -> bool {
    headers.get("origin").and_then(|value| value.to_str().ok()) == Some(origin)
}

async fn session(mut socket: WebSocket) {
    if let Err(error) = codex::run(&mut socket).await {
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
