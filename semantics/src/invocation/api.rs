//! HTTP boundary; invocation service resolves descriptions without performing business operations.
use super::{Resolve, SqlRequest, resolve_request, resolve_sql};
use crate::{AppState, auth::Principal, http::Error};
use axum::{Extension, Json, extract::State};
use serde_json::Value;
pub async fn resolve(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    Json(mut r): Json<Resolve>,
) -> Result<Json<Value>, Error> {
    let s = s.snapshot_for(&p).await?;
    r.asset_path = s.catalog.get(&r.asset_path, &p)?.asset_path.clone();
    if !p.can_invoke(&r.asset_path) {
        return Err(Error::missing());
    }
    let definitions = super::extract(
        &s.catalog,
        s.targets
            .as_deref()
            .ok_or_else(|| Error::invalid("Execution targets unavailable."))?,
    )
    .map_err(|e| Error::invalid(e.to_string()))?;
    let binding = definitions.get(&r.asset_path).ok_or_else(Error::missing)?;
    resolve_request(&s, &p, r, binding).map(Json)
}
pub async fn sql(
    State(s): State<AppState>,
    Extension(p): Extension<Principal>,
    trace: Option<Extension<opentelemetry::Context>>,
    Json(r): Json<SqlRequest>,
) -> Result<Json<Value>, Error> {
    let parent = trace.map(|trace| trace.0);
    let s = sql_stage(
        parent.as_ref(),
        "ats.semantics.sql.authorized_catalog",
        s.snapshot_for(&p),
    )
    .await?;
    let allowed = s
        .catalog
        .assets
        .values()
        .filter(|a| a.document["type"] == "table" && p.can_invoke(&a.asset_path))
        .map(|a| a.asset_path.clone())
        .collect::<Vec<_>>();
    let mut bindings = sql_stage(parent.as_ref(), "ats.semantics.sql.bindings", async {
        super::extract(
            &s.catalog,
            s.targets
                .as_deref()
                .ok_or_else(|| Error::invalid("Execution targets unavailable."))?,
        )
        .map_err(|e| Error::invalid(e.to_string()))
    })
    .await?;
    bindings.retain(|path, _| allowed.contains(path));
    sql_stage(parent.as_ref(), "ats.semantics.sql.resolve", async {
        resolve_sql(&s, &p, r, &bindings).map(Json)
    })
    .await
}

pub(crate) async fn sql_stage<T>(
    parent: Option<&opentelemetry::Context>,
    id: &'static str,
    future: impl std::future::Future<Output = Result<T, Error>>,
) -> Result<T, Error> {
    use opentelemetry::{
        KeyValue, global,
        trace::{Span, Status, Tracer},
    };
    let Some(parent) = parent else {
        return future.await;
    };
    let tracer = global::tracer("semantics.invocation");
    let start = std::time::Instant::now();
    let epoch = std::time::SystemTime::now();
    let mut span = tracer
        .span_builder(id)
        .with_start_time(epoch)
        .with_attributes(vec![
            KeyValue::new("trace.entry.id", "ats.skill.run_sql"),
            KeyValue::new("trace.operation.id", id),
            KeyValue::new("code.file.path", "semantics/src/invocation/api.rs"),
            KeyValue::new("code.function.name", "sql"),
            KeyValue::new(
                "code.revision",
                option_env!("ATS_CODE_REVISION").unwrap_or("development"),
            ),
        ])
        .start_with_context(&tracer, parent);
    let result = future.await;
    if result.is_err() {
        span.set_status(Status::error("SQL resolution failed"));
    }
    span.end_with_timestamp(epoch + start.elapsed());
    result
}
