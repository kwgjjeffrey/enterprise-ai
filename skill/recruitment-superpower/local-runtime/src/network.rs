//! Verified HTTPS and bounded recovery shared by authorization, Semantics and application calls.
//! Retry only reads, or connection failures before a request could reach the server.
use anyhow::Result;
use reqwest::{Client, RequestBuilder, Response, StatusCode};
use serde_json::{Value, json};
use std::{error::Error, fmt, sync::Arc, time::Duration};

fn builder() -> Result<reqwest::ClientBuilder> {
    // Use modern standard TLS key exchanges explicitly; reqwest 0.12's ring default
    // cannot offer the hybrid exchange used by current browsers. Keep normal roots,
    // hostname verification and safe protocol versions. Never fall back to insecure TLS.
    let tls = rustls::ClientConfig::builder_with_provider(Arc::new(
        rustls::crypto::aws_lc_rs::default_provider(),
    ))
    .with_safe_default_protocol_versions()?
    .with_root_certificates(rustls::RootCertStore {
        roots: webpki_roots::TLS_SERVER_ROOTS.to_vec(),
    })
    .with_no_client_auth();
    Ok(Client::builder().use_preconfigured_tls(tls))
}

pub fn local_client() -> Result<Client> {
    Ok(builder()?
        .no_proxy()
        .connect_timeout(Duration::from_secs(30))
        .build()?)
}

pub fn client() -> Result<Client> {
    Ok(builder()?
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(25))
        .redirect(reqwest::redirect::Policy::none())
        .build()?)
}

#[derive(Debug)]
pub struct RemoteFailure {
    pub code: &'static str,
    pub stage: &'static str,
    pub origin: String,
    pub reason: &'static str,
    pub attempts: usize,
    pub retryable: bool,
    pub status: Option<u16>,
}
impl RemoteFailure {
    pub fn response(stage: &'static str, origin: &str, status: StatusCode) -> Self {
        Self {
            code: "REMOTE_SERVICE_UNAVAILABLE",
            stage,
            origin: origin.into(),
            reason: "unexpected_response",
            attempts: 1,
            retryable: status.is_server_error() || status == StatusCode::TOO_MANY_REQUESTS,
            status: Some(status.as_u16()),
        }
    }
    pub fn json(&self) -> Value {
        let mut value = json!({"code":self.code,"stage":self.stage,"service":self.origin,
            "reason":self.reason,"attempts":self.attempts,"retryable":self.retryable,
            "message":self.to_string()});
        if let Some(status) = self.status {
            value["status"] = json!(status);
        }
        value
    }
}
impl fmt::Display for RemoteFailure {
    fn fmt(&self, out: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            out,
            "The local runtime is running, but {} could not complete {} ({}, {} attempt(s)). Login credentials were retained. Check this service's HTTPS connectivity; restarting the runtime will not repair an unavailable remote service.",
            self.origin, self.stage, self.reason, self.attempts
        )
    }
}
impl Error for RemoteFailure {}

fn reason(error: &reqwest::Error) -> &'static str {
    if error.is_timeout() {
        return "timeout";
    }
    let mut current: Option<&(dyn Error + 'static)> = Some(error);
    while let Some(cause) = current {
        if let Some(io) = cause.downcast_ref::<std::io::Error>() {
            match io.kind() {
                std::io::ErrorKind::ConnectionReset => return "connection_reset",
                std::io::ErrorKind::ConnectionRefused => return "connection_refused",
                _ => {}
            }
        }
        current = cause.source();
    }
    if error.is_connect() {
        "https_connection_failed"
    } else {
        "response_interrupted"
    }
}

pub async fn send(
    request: RequestBuilder,
    stage: &'static str,
    origin: &str,
    replay_read: bool,
) -> Result<Response> {
    let mut attempts = 0;
    loop {
        attempts += 1;
        let response = request
            .try_clone()
            .ok_or_else(|| anyhow::anyhow!("Request body cannot be replayed"))?
            .send()
            .await;
        match response {
            Ok(response) => {
                let retry_status = matches!(response.status().as_u16(), 429 | 502 | 503 | 504);
                if !replay_read || !retry_status {
                    return Ok(response);
                }
                if attempts == 3 {
                    let mut failure = RemoteFailure::response(stage, origin, response.status());
                    failure.attempts = attempts;
                    return Err(failure.into());
                }
            }
            Err(error) => {
                // A refresh rotates its token and a business POST may already have committed.
                // Never replay those after an ambiguous timeout or lost response.
                if attempts == 3 || (!error.is_connect() && !replay_read) || error.is_builder() {
                    return Err(RemoteFailure {
                        code: "REMOTE_CONNECTION_FAILED",
                        stage,
                        origin: origin.into(),
                        reason: reason(&error),
                        attempts,
                        retryable: error.is_connect() || replay_read,
                        status: None,
                    }
                    .into());
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(if attempts == 1 { 250 } else { 750 })).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        Router,
        routing::{get, post},
    };
    use std::sync::atomic::{AtomicUsize, Ordering};

    async fn failing_service() -> (String, Arc<AtomicUsize>, tokio::task::JoinHandle<()>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let handler = move || {
            let counter = counter.clone();
            async move {
                counter.fetch_add(1, Ordering::SeqCst);
                StatusCode::SERVICE_UNAVAILABLE
            }
        };
        let router = Router::new().route("/", get(handler.clone()).post(handler));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        (origin, calls, task)
    }
    #[tokio::test]
    async fn transient_reads_retry_but_refresh_and_writes_do_not_replay_http_responses() {
        let (origin, calls, task) = failing_service().await;
        let client = client().unwrap();
        let failure = send(client.get(&origin), "semantics", &origin, true)
            .await
            .unwrap_err();
        assert_eq!(failure.downcast_ref::<RemoteFailure>().unwrap().attempts, 3);
        assert_eq!(calls.load(Ordering::SeqCst), 3);
        send(
            client
                .post(&origin)
                .json(&json!({"refreshToken":"private"})),
            "authorization.refresh",
            &origin,
            false,
        )
        .await
        .unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 4);
        task.abort();
    }
    #[tokio::test]
    async fn ambiguous_write_timeout_is_not_replayed_and_diagnostics_do_not_expose_query_or_body() {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = calls.clone();
        let router = Router::new().route(
            "/",
            post(move || {
                let counter = counter.clone();
                async move {
                    counter.fetch_add(1, Ordering::SeqCst);
                    tokio::time::sleep(Duration::from_secs(1)).await;
                    "ok"
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let task = tokio::spawn(async move {
            axum::serve(listener, router).await.unwrap();
        });
        let error = send(
            client()
                .unwrap()
                .post(format!("{origin}/?secret=hidden"))
                .json(&json!({"refreshToken":"hidden"}))
                .timeout(Duration::from_millis(50)),
            "authorization.refresh",
            &origin,
            false,
        )
        .await
        .unwrap_err();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        let detail = error.downcast_ref::<RemoteFailure>().unwrap();
        assert!(!detail.retryable);
        assert!(!detail.json().to_string().contains("hidden"));
        task.abort();
    }
    #[tokio::test]
    #[ignore = "Explicit live HTTPS check; requires the production endpoints"]
    async fn live_verified_https() {
        for url in [
            "https://recruitment.zhiyuanwangluo.online/api/health",
            "https://semantics.zhiyuanwangluo.online/health",
        ] {
            let response = client().unwrap().get(url).send().await.unwrap();
            println!("{url} {}", response.status());
            assert!(response.status().is_success());
        }
    }
}
