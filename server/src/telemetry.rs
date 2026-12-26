//! Bounded, authenticated browser intake and correlated server spans. No request
//! queries, SQL text, identities, cookies or business payloads enter telemetry.
use axum::{
    Json, Router,
    body::Bytes,
    extract::{DefaultBodyLimit, MatchedPath, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    middleware::Next,
    response::{IntoResponse, Response},
    routing::{get, post},
};
use opentelemetry::propagation::TextMapPropagator;
use opentelemetry::{
    Context, KeyValue, global,
    propagation::Extractor,
    trace::{Span, SpanKind, Status, TraceContextExt, Tracer},
};
use opentelemetry_proto::tonic::collector::trace::v1::ExportTraceServiceRequest;
use opentelemetry_sdk::{Resource, propagation::TraceContextPropagator, trace::SdkTracerProvider};
use prost::Message;
use serde::Deserialize;
use std::{
    collections::HashMap,
    future::Future,
    sync::{
        Arc,
        atomic::{AtomicU64, Ordering},
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{Mutex, mpsc};

tokio::task_local! { static CURRENT: (Context, String); }
const REVISION: &str = env!("ATS_CODE_REVISION");
#[derive(Deserialize)]
struct Source {
    path: String,
    function: String,
}
#[derive(Deserialize)]
struct Definition {
    id: String,
    source: Source,
}
#[derive(Deserialize)]
struct Registry {
    operations: Vec<Definition>,
    spans: Vec<Definition>,
}
fn registry() -> &'static Registry {
    static REGISTRY: std::sync::OnceLock<Registry> = std::sync::OnceLock::new();
    REGISTRY.get_or_init(|| {
        serde_json::from_str(include_str!("../tracing/registry.json"))
            .expect("valid server trace registry")
    })
}
fn attributes(id: &str, entry: &str) -> Vec<KeyValue> {
    let definition = registry()
        .operations
        .iter()
        .chain(&registry().spans)
        .find(|value| value.id == id)
        .expect("registered server span");
    vec![
        KeyValue::new("trace.entry.id", entry.to_owned()),
        KeyValue::new("trace.operation.id", id.to_owned()),
        KeyValue::new("code.file.path", definition.source.path.clone()),
        KeyValue::new("code.function.name", definition.source.function.clone()),
        KeyValue::new("code.revision", REVISION),
    ]
}
#[derive(Default)]
struct Counters {
    accepted: AtomicU64,
    delivered: AtomicU64,
    dropped: AtomicU64,
}
#[derive(Clone)]
pub struct Intake {
    sender: mpsc::Sender<Bytes>,
    counters: Arc<Counters>,
    limits: Arc<Mutex<HashMap<String, (Instant, u32)>>>,
}
pub struct Telemetry {
    pub intake: Option<Intake>,
    provider: Option<SdkTracerProvider>,
}
impl Telemetry {
    pub fn initialize() -> anyhow::Result<Self> {
        use opentelemetry_otlp::WithExportConfig;
        let Ok(endpoint) = std::env::var("OTEL_EXPORTER_OTLP_TRACES_ENDPOINT") else {
            return Ok(Self {
                intake: None,
                provider: None,
            });
        };
        anyhow::ensure!(
            endpoint.starts_with("https://") || endpoint.starts_with("http://127.0.0.1:"),
            "Use a protected OTLP endpoint"
        );
        let exporter = opentelemetry_otlp::SpanExporter::builder()
            .with_http()
            .with_protocol(opentelemetry_otlp::Protocol::HttpBinary)
            .with_endpoint(endpoint.clone())
            .with_timeout(Duration::from_secs(5))
            .build()?;
        let provider = SdkTracerProvider::builder()
            .with_batch_exporter(exporter)
            .with_resource(
                Resource::builder()
                    .with_service_name("ats-server")
                    .with_attribute(KeyValue::new("service.version", REVISION))
                    .build(),
            )
            .build();
        global::set_tracer_provider(provider.clone());
        let (sender, mut receiver) = mpsc::channel::<Bytes>(32);
        let counters = Arc::new(Counters::default());
        let worker = counters.clone();
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(5))
            .build()?;
        let headers = std::env::var("OTEL_EXPORTER_OTLP_TRACES_HEADERS").unwrap_or_default();
        let mut protected = reqwest::header::HeaderMap::new();
        for (key, value) in headers.split(',').filter_map(|value| value.split_once('=')) {
            protected.insert(
                reqwest::header::HeaderName::from_bytes(key.trim().as_bytes())?,
                value.trim().parse()?,
            );
        }
        tokio::spawn(async move {
            while let Some(bytes) = receiver.recv().await {
                // One delivery at a time with one bounded retry. Export latency never
                // occupies an HTTP handler, and the queue has a fixed memory bound.
                let mut success = false;
                for _ in 0..2 {
                    match client
                        .post(&endpoint)
                        .headers(protected.clone())
                        .header("content-type", "application/x-protobuf")
                        .body(bytes.clone())
                        .send()
                        .await
                    {
                        Ok(response) if response.status().is_success() => {
                            success = true;
                            break;
                        }
                        Ok(response) if response.status().is_client_error() => break,
                        _ => {}
                    }
                }
                if success {
                    worker.delivered.fetch_add(1, Ordering::Relaxed);
                } else {
                    worker.dropped.fetch_add(1, Ordering::Relaxed);
                }
            }
        });
        Ok(Self {
            intake: Some(Intake {
                sender,
                counters,
                limits: Arc::new(Mutex::new(HashMap::new())),
            }),
            provider: Some(provider),
        })
    }
    pub fn shutdown(&self) {
        if let Some(provider) = &self.provider {
            let _ = provider.shutdown();
        }
    }
}
pub fn routes(intake: Option<Intake>) -> Router {
    Router::new()
        .route("/telemetry/traces", post(ingest))
        .route("/telemetry/status", get(status))
        .route("/telemetry/clock", get(clock))
        .layer(DefaultBodyLimit::max(65536))
        .with_state(intake)
}
async fn clock() -> Json<serde_json::Value> {
    let received = epoch_ms();
    Json(
        serde_json::json!({"receivedMs":received,"sentMs":epoch_ms(),"reference":"ats-server","calibration":{"uncertaintyMs":1}}),
    )
}
fn epoch_ms() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs_f64()
        * 1000.0
}
async fn status(State(intake): State<Option<Intake>>) -> Json<serde_json::Value> {
    Json(match intake {
        Some(value) => {
            serde_json::json!({"enabled":true,"revision":REVISION,"acceptedBatches":value.counters.accepted.load(Ordering::Relaxed),"deliveredBatches":value.counters.delivered.load(Ordering::Relaxed),"droppedBatches":value.counters.dropped.load(Ordering::Relaxed),"queuedBatches":32-value.sender.capacity()})
        }
        None => serde_json::json!({"enabled":false}),
    })
}
async fn ingest(
    State(intake): State<Option<Intake>>,
    actor: Option<axum::Extension<crate::auth::UserId>>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    let Some(intake) = intake else {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    };
    if headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        != Some("application/x-protobuf")
    {
        return StatusCode::UNSUPPORTED_MEDIA_TYPE.into_response();
    }
    let actor = actor
        .map(|value| value.0.to_string())
        .unwrap_or_else(|| "local".to_owned());
    let mut limits = intake.limits.lock().await;
    limits.retain(|_, (time, _)| time.elapsed() < Duration::from_secs(60));
    if limits.len() >= 256 && !limits.contains_key(&actor) {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    let counter = limits.entry(actor).or_insert((Instant::now(), 0));
    counter.1 += 1;
    if counter.1 > 60 {
        return StatusCode::TOO_MANY_REQUESTS.into_response();
    }
    drop(limits);
    let Ok(mut payload) = ExportTraceServiceRequest::decode(body) else {
        return StatusCode::BAD_REQUEST.into_response();
    };
    let mut count = 0;
    // Enforce a schema at the public boundary. Reject arbitrary attributes/content
    // even from a signed-in caller; the browser never receives provider secrets.
    for resource in &mut payload.resource_spans {
        if let Some(value) = &mut resource.resource {
            value.attributes.retain(|attribute| {
                matches!(attribute.key.as_str(), "service.name" | "service.version")
            });
        }
        for scope in &mut resource.scope_spans {
            for span in &mut scope.spans {
                count += 1;
                if count > 64
                    || !matches!(
                        span.name.as_str(),
                        "ats.page.load"
                            | "ats.page.navigate"
                            | "ats.page.filter"
                            | "ats.http.client"
                    )
                    || span.trace_id.len() != 16
                    || span.span_id.len() != 8
                {
                    return StatusCode::BAD_REQUEST.into_response();
                }
                span.events.clear();
                span.links.clear();
                if let Some(status) = &mut span.status {
                    status.message.clear();
                }
                span.attributes.retain(|attribute| {
                    matches!(
                        attribute.key.as_str(),
                        "trace.entry.id"
                            | "trace.operation.id"
                            | "trace.outcome"
                            | "trace.duration_ms"
                            | "trace.clock.offset_ms"
                            | "trace.clock.quality"
                            | "trace.clock.uncertainty_ms"
                            | "http.route"
                            | "http.request.method"
                            | "http.response.status_code"
                            | "code.file.path"
                            | "code.function.name"
                            | "code.revision"
                    )
                });
            }
        }
    }
    if count == 0 {
        return StatusCode::BAD_REQUEST.into_response();
    }
    match intake.sender.try_send(Bytes::from(payload.encode_to_vec())) {
        Ok(()) => {
            intake.counters.accepted.fetch_add(1, Ordering::Relaxed);
            (
                StatusCode::OK,
                [(header::CONTENT_TYPE, "application/x-protobuf")],
                Bytes::new(),
            )
                .into_response()
        }
        Err(_) => {
            intake.counters.dropped.fetch_add(1, Ordering::Relaxed);
            StatusCode::TOO_MANY_REQUESTS.into_response()
        }
    }
}
struct Headers<'a>(&'a HeaderMap);
impl Extractor for Headers<'_> {
    fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key)?.to_str().ok()
    }
    fn keys(&self) -> Vec<&str> {
        vec!["traceparent"]
    }
}
pub async fn http_trace(mut request: Request, next: Next) -> Response {
    let path = request.uri().path();
    if (!path.starts_with("/api/") && path != "/v1/invocations/sql")
        || path.starts_with("/api/telemetry/")
    {
        return next.run(request).await;
    }
    let parent = TraceContextPropagator::new().extract(&Headers(request.headers()));
    let entry = request
        .headers()
        .get("baggage")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| {
            value
                .split(',')
                .find_map(|part| part.trim().strip_prefix("trace.entry.id="))
        })
        .filter(|value| {
            matches!(
                *value,
                "ats.page.load" | "ats.page.navigate" | "ats.page.filter" | "ats.skill.run_sql"
            )
        })
        .unwrap_or("ats.http.request")
        .to_owned();
    let operation = if parent.span().span_context().is_valid() {
        "ats.http.server"
    } else {
        "ats.http.request"
    };
    let route = request
        .extensions()
        .get::<MatchedPath>()
        .map(|value| value.as_str())
        .unwrap_or("/api/{unmatched}")
        .to_owned();
    let tracer = global::tracer("ats.server");
    let mut span = tracer
        .span_builder("ats.http.server")
        .with_kind(SpanKind::Server)
        .with_attributes(attributes(operation, &entry))
        .start_with_context(&tracer, &parent);
    span.set_attribute(KeyValue::new("http.route", route));
    span.set_attribute(KeyValue::new(
        "http.request.method",
        request.method().to_string(),
    ));
    let start = Instant::now();
    let epoch = SystemTime::now();
    let cx = parent.with_span(span);
    if path == "/v1/invocations/sql" && entry == "ats.skill.run_sql" {
        request.extensions_mut().insert(cx.clone());
    }
    let mut response = CURRENT.scope((cx.clone(), entry), next.run(request)).await;
    let duration = start.elapsed();
    cx.span().set_attribute(KeyValue::new(
        "http.response.status_code",
        i64::from(response.status().as_u16()),
    ));
    if response.status().is_server_error() || response.status().is_client_error() {
        cx.span().set_status(Status::error("HTTP failure"));
    }
    cx.span().end_with_timestamp(epoch + duration);
    if let Ok(value) =
        HeaderValue::from_str(&format!("app;dur={:.3}", duration.as_secs_f64() * 1000.0))
    {
        response.headers_mut().insert("server-timing", value);
    }
    response
}
pub async fn step<T, E>(
    id: &'static str,
    future: impl Future<Output = Result<T, E>>,
) -> Result<T, E> {
    let Ok((parent, entry)) = CURRENT.try_with(Clone::clone) else {
        return future.await;
    };
    let tracer = global::tracer("ats.server");
    let span = tracer
        .span_builder(id)
        .with_attributes(attributes(id, &entry))
        .start_with_context(&tracer, &parent);
    let cx = parent.with_span(span);
    let epoch = SystemTime::now();
    let start = Instant::now();
    let result = CURRENT.scope((cx.clone(), entry), future).await;
    if result.is_err() {
        cx.span().set_status(Status::error("Operation failed"));
    }
    cx.span().end_with_timestamp(epoch + start.elapsed());
    result
}

/// Content-hashed Vite files are immutable; the HTML entry must discover the
/// current release. APIs retain their authenticated no-store policy.
pub async fn static_cache(request: Request, next: Next) -> Response {
    let asset = request.uri().path().starts_with("/assets/")
        || request.uri().path().starts_with("/page-files/")
        || request.uri().path().starts_with("/page-runner/assets/");
    let mut response = next.run(request).await;
    let html = response
        .headers()
        .get(header::CONTENT_TYPE)
        .is_some_and(|value| value.as_bytes().starts_with(b"text/html"));
    if html && !response.headers().contains_key(header::CACHE_CONTROL) {
        response
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    } else if asset && response.status().is_success() {
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=31536000, immutable"),
        );
    }
    response
}
