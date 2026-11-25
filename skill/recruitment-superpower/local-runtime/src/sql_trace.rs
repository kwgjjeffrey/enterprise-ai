use opentelemetry::{
    Context, KeyValue, global,
    propagation::{Extractor, Injector, TextMapPropagator},
    trace::{SpanKind, Status, TraceContextExt, Tracer},
};
use opentelemetry_otlp::WithExportConfig;
use opentelemetry_sdk::{Resource, propagation::TraceContextPropagator, trace::SdkTracerProvider};
use std::{
    future::Future,
    sync::OnceLock,
    time::{Instant, SystemTime},
};

const ENTRY: &str = "ats.skill.run_sql";
const REGISTRY: &str = include_str!("../../tracing/registry.json");
const REVISION: &str = match option_env!("ATS_CODE_REVISION") {
    Some(value) => value,
    None => "development",
};
tokio::task_local! { static CURRENT: Context; }

struct Parent<'a>(&'a str);
impl Extractor for Parent<'_> {
    fn get(&self, key: &str) -> Option<&str> {
        (key == "traceparent").then_some(self.0)
    }
    fn keys(&self) -> Vec<&str> {
        vec!["traceparent"]
    }
}
struct RequestHeaders(reqwest::header::HeaderMap);
impl Injector for RequestHeaders {
    fn set(&mut self, key: &str, value: String) {
        if let (Ok(name), Ok(value)) = (
            reqwest::header::HeaderName::from_bytes(key.as_bytes()),
            value.parse(),
        ) {
            self.0.insert(name, value);
        }
    }
}

pub(crate) fn initialize() -> anyhow::Result<Option<SdkTracerProvider>> {
    let Ok(endpoint) = std::env::var("ATS_DAEMON_OTLP_ENDPOINT") else {
        return Ok(None);
    };
    anyhow::ensure!(
        endpoint.starts_with("https://") || endpoint.starts_with("http://127.0.0.1:"),
        "Use a protected trace endpoint"
    );
    let exporter = opentelemetry_otlp::SpanExporter::builder()
        .with_http()
        .with_protocol(opentelemetry_otlp::Protocol::HttpBinary)
        .with_endpoint(endpoint)
        .with_timeout(std::time::Duration::from_secs(3))
        .build()?;
    let provider = SdkTracerProvider::builder()
        .with_batch_exporter(exporter)
        .with_resource(Resource::builder().with_service_name("ats-daemon").build())
        .build();
    global::set_tracer_provider(provider.clone());
    Ok(Some(provider))
}

pub(crate) async fn operation<T>(
    wire: Option<&str>,
    future: impl Future<Output = T>,
    failed: impl FnOnce(&T) -> bool,
) -> T {
    let Some(wire) = wire.filter(|wire| wire.len() == 55) else {
        return future.await;
    };
    let parent = TraceContextPropagator::new().extract(&Parent(wire));
    if !parent.span().span_context().is_valid() {
        return future.await;
    }
    CURRENT
        .scope(
            parent,
            stage("ats.daemon.sql", SpanKind::Internal, future, failed),
        )
        .await
}

pub(crate) async fn step<T>(
    id: &'static str,
    future: impl Future<Output = anyhow::Result<T>>,
) -> anyhow::Result<T> {
    stage(id, SpanKind::Internal, future, Result::is_err).await
}

pub(crate) async fn remote<T>(
    id: &'static str,
    future: impl Future<Output = anyhow::Result<T>>,
) -> anyhow::Result<T> {
    stage(id, SpanKind::Client, future, Result::is_err).await
}

pub(crate) fn propagate(request: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
    let Ok(current) = CURRENT.try_with(Clone::clone) else {
        return request;
    };
    let mut headers = RequestHeaders(reqwest::header::HeaderMap::new());
    TraceContextPropagator::new().inject_context(&current, &mut headers);
    request
        .headers(headers.0)
        .header("baggage", format!("trace.entry.id={ENTRY}"))
}

async fn stage<T>(
    id: &'static str,
    kind: SpanKind,
    future: impl Future<Output = T>,
    failed: impl FnOnce(&T) -> bool,
) -> T {
    let Ok(parent) = CURRENT.try_with(Clone::clone) else {
        return future.await;
    };
    static PARSED: OnceLock<serde_json::Value> = OnceLock::new();
    let registry =
        PARSED.get_or_init(|| serde_json::from_str(REGISTRY).expect("SQL trace registry"));
    let source = &registry["spans"]
        .as_array()
        .expect("SQL trace spans")
        .iter()
        .find(|span| span["id"] == id)
        .expect("registered SQL stage")["source"];
    let tracer = global::tracer("ats.daemon.sql");
    let epoch = SystemTime::now();
    let started = Instant::now();
    let span = tracer
        .span_builder(id)
        .with_kind(kind)
        .with_start_time(epoch)
        .with_attributes(vec![
            KeyValue::new("trace.entry.id", ENTRY),
            KeyValue::new("trace.operation.id", id),
            KeyValue::new(
                "code.file.path",
                source["path"].as_str().unwrap_or_default().to_owned(),
            ),
            KeyValue::new(
                "code.function.name",
                source["function"].as_str().unwrap_or_default().to_owned(),
            ),
            KeyValue::new("code.revision", REVISION),
            KeyValue::new("trace.clock.quality", "uncalibrated"),
        ])
        .start_with_context(&tracer, &parent);
    let context = parent.with_span(span);
    let result = CURRENT.scope(context.clone(), future).await;
    if failed(&result) {
        context.span().set_status(Status::error("SQL step failed"));
    }
    context.span().end_with_timestamp(epoch + started.elapsed());
    result
}
