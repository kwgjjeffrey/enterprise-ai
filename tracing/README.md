# Page performance

Use the installed Agent Dev Suite with `--repo` pointing at this checkout. The index references the unchanged unit registries shipped in the web/server artifacts.

The implemented boundary is **page interaction to committed data**: initial load (including session), route/history navigation, and schema-driven search/filter application (including debounce). Client JSON decode, authenticated HTTP handling, session lookup and the main recruiting read queries retain the same W3C trace ID. Each asynchronous request captures its own parent. Superseded operations are cancelled; handled API errors fail the page root. Forms, background refreshes without a current page operation, video/WS sessions and chat/agent executions are not claimed as complete user-operation coverage. Their ordinary HTTP calls can appear as transport spans.

`VITE_ATS_TRACING_ENABLED=1` enables the web SDK at build time. With no configured server destination tracing stays disabled by default. Set `ATS_CODE_REVISION` for both builds. The server consumes its own registry via `include_str!`; the frontend imports its owning registry. The server uses the official OTel SDK and OTLP HTTP/protobuf exporter. The authenticated browser intake accepts bounded protobuf batches and forwards them on a bounded background queue. Provider credentials belong only in the root-owned server environment.

Server settings:

- `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`: full `/v1/traces` endpoint.
- `OTEL_EXPORTER_OTLP_TRACES_HEADERS`: protected authorization header.
- `OTEL_BSP_MAX_QUEUE_SIZE=512`, `OTEL_BSP_MAX_EXPORT_BATCH_SIZE=64`, `OTEL_BSP_SCHEDULE_DELAY=1000` are suggested bounded server settings.

Intake limits: 64 KiB body, 64 spans/batch, 60 batches/minute/account, 32 queued batches, one delivery worker, 5-second timeout and at most one retry. `/api/telemetry/status` reports accepted, delivered, dropped and queued **browser batches** separately. SDK export errors are not inferred from acceptance. The intake allowlists metadata, drops events, links and status messages, and never captures business values or prompt bodies. Paths are templated; search queries and identities are omitted. Browser clock calibration uses three four-timestamp probes, refreshes every four minutes and on online/resume, expires after five minutes or a wall-clock jump, and exposes uncertainty. Do not infer network latency from uncertain cross-host timestamps; `Server-Timing: app` and same-clock client durations are independent measurements.

Checks:

```sh
node ~/.codex/skills/trace/trace.mjs check --repo "$PWD"
node --test tracing/scripts/clock.test.mjs
node ~/.codex/skills/trace/trace.mjs executions --operation ats.page.navigate --repo "$PWD" --config /private/ats/connection.json
node ~/.codex/skills/trace/trace.mjs trace --id TRACE_ID --repo "$PWD" --config /private/ats/connection.json
```

`window.atsPerformance.recent()` returns the last 50 page timings/trace IDs for diagnostics; `state()` exposes the active operation/pending-request count without business values; `flush()` requests an exporter flush and `clock()` returns calibration quality. These contain no business content and are not persisted. Root timing waits for React effects and commit; loading/error/cancellation cases must be exercised against a real API. A trace intake 200 is not proof of provider delivery: read the exact trace back and inspect browser → client → server → query parent IDs.

Reads use a 10-second, 64-entry memory cache and share in-flight requests. Any successful mutation clears it and refreshes mounted consumers; explicit Retry and window focus refresh bypass it. A request abandoned by every consumer is cancelled. Auth/session responses are never cached, and sign-out/session expiry clears cached records. No background storage is used. External changes can remain cached for at most 10 seconds; focused-window refresh and existing activity-specific reconciliation remain in place.

A repeatable browser probe lives in `tracing/scripts/browser-perf.cjs`. Supply an installed Playwright module with `PLAYWRIGHT_MODULE`, the target `ATS_ORIGIN`, an output path `ATS_OUT`, and optionally a private `ATS_PERF_SESSION_FILE` containing an authorized short-lived session token. It performs read-only navigation against the real API, redacts record IDs from request paths and records bounded samples (including a fixed 80ms stabilization allowance). Compare the same client, paths and completion selectors; distinguish the first uncached detail from returns within the 10-second cache window. Never describe these three repetitions as production p95/p99.

## Concrete GUI catalog and preview

`frontend/scripts/derive-trace.ts` inventories the live page schema surfaces into the owning frontend registry. Run it from `frontend/` after adding a page. Runtime uses those same route/navigation predicates to choose a concrete `ats.gui.*` operation; search includes its debounce. These operations measure opening/reading an editor, **not saving or completing its business action**. Unverified surfaces remain `candidate`; never interpret their registration as acceptance. Generic `ats.page.*` IDs remain fallbacks and historical measurements.

The catalog at `http://127.0.0.1:53482` previews the production ATS diagnostic document. Select **Connect ATS preview**, sign in to ATS in the popup if needed, and select **Authorize read-only preview**. The embedded credential expires after 15 minutes and is partitioned to the catalog’s site. Its underlying ATS session must remain valid. Requests made with the preview credential may only read workspace data. The locator accepts messages from the exact catalog origin and can navigate to registered targets without submitting business actions.

For local development, launch the catalog with `TRACE_LOCATOR_EMBED_URL=http://127.0.0.1:4285/applications?ats-diagnostics=1` and run the developer frontend and its local ATS API. Production metrics are queried with the protected Grafana configuration. Provider credentials stay outside the browser.

The standard `frontend/tracing/page-locator/` module is enabled only on localhost with the explicit diagnostic query. It accepts only the catalog's exact origin and parent window. Vite permits only self and that catalog origin as frame ancestors. Locating marks safe existing navigation links/tabs; it never submits forms, changes stages or creates records. Record/editor prerequisites that cannot be safely resolved report unavailable rather than claiming successful location. The highlighter is installed from Agent Dev Suite unchanged with its version/hash receipt; HMR disposes listeners and observers.

For compatibility with the authenticated intake, span names and `trace.entry.id` retain the stable `ats.page.load/navigate/filter` categories across all services. The root's `trace.operation.id` is the concrete `ats.gui.*` ID. Catalog metrics must query `trace.operation.id`, not the broad entry category. This separation preserves W3C parents and entry baggage without widening the public telemetry schema.
