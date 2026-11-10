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

#[tokio::main]
async fn main() -> anyhow::Result<()> {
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
    let router = Router::new()
        .route("/api/status", get(status))
        .route("/api/chat", get(chat))
        .with_state(origin);
    axum::serve(listener, router).await?;
    Ok(())
}

async fn status(State(origin): State<String>, headers: HeaderMap) -> impl IntoResponse {
    // The launcher verifies the daemon and the requested origin without starting Codex.
    let status = if accepts_origin(&headers, &origin) {
        StatusCode::OK
    } else {
        StatusCode::FORBIDDEN
    };
    (status, "ats-daemon/1")
}

async fn chat(
    State(origin): State<String>,
    headers: HeaderMap,
    upgrade: WebSocketUpgrade,
) -> impl IntoResponse {
    // The daemon is a user-local bridge. Other websites cannot open its chat socket.
    if !accepts_origin(&headers, &origin) {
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
