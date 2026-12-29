import { context, propagation, trace, SpanKind, SpanStatusCode, type Context, type Span } from "@opentelemetry/api";
import { WebTracerProvider } from "@opentelemetry/sdk-trace-web";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { W3CBaggagePropagator, W3CTraceContextPropagator, CompositePropagator } from "@opentelemetry/core";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { matchPath } from "react-router-dom";
import registry from "../../tracing/registry.json";
import { CalibratedClock } from "../../../tracing/adapters/clock.mjs";

declare const __ATS_REVISION__: string;
const revision = __ATS_REVISION__;
const clock = new CalibratedClock(async () => {
  const response = await fetch("/api/telemetry/clock", { signal: AbortSignal.timeout(2000) });
  if (!response.ok) throw new Error("Clock unavailable");
  return response.json();
});
const tracer = () => trace.getTracer("ats.pages");
let provider: WebTracerProvider | undefined;
let active: PageOperation | undefined;
let quiet: ReturnType<typeof setTimeout> | undefined;
let sequence = 0;
const recent: { id: string; traceId: string; ms: number; outcome: string }[] = [];
type PageOperation = { id: string; span: Span; context: Context; started: number; epoch: number; pending: number; failed: boolean; sequence: number; deadline: ReturnType<typeof setTimeout>; route: string; awaitingFilter?: boolean };
export function routeTemplate(path: string) {
  const segments = new Set(["api", "recruitment", "auth", "session", "logout", "talent", "facets", "applications", "jobs", "leads", "tasks", "notes", "stage", "activities", "pending-evaluations", "evaluation-tasks", "evaluators", "evaluation-reasons", "config", "offices", "new", "edit", "complete", "withdraw"]);
  return path.split("/").map(segment => !segment || segments.has(segment) ? segment : ":id").join("/");
}

// Concrete entry selection consumes the live registry; no user values are exported.
export function surfaceOperation(url = new URL(location.href)) {
  return registry.operations.filter(operation => {
    const match = (operation.entry as {match?: {routes: string[]; navigation: Record<string,string>}}).match;
    return match && !operation.id.endsWith(".filter") && match.routes.some(route => matchPath({path:route,end:true},url.pathname))
      && Object.entries(match.navigation).every(([key,value]) => url.searchParams.get(key) === value);
  }).sort((a,b) => {
    const score = (operation: typeof a) => { const m = (operation.entry as unknown as {match:{routes:string[];navigation:object;editor:boolean}}).match;
      return Object.keys(m.navigation).length * 1000 + (m.editor ? 10000 : 0) + m.routes[0].split("/").filter(part=>part&&!part.startsWith(":")).length; };
    return score(b)-score(a);
  })[0]?.id;
}

function begin(id: string, initial = false) {
  if (active) finish(active, "cancelled");
  const definition = registry.operations.find(operation => operation.id === id)!;
  const started = initial ? 0 : performance.now();
  const epoch = clock.now() - (performance.now() - started);
  // Keep the existing authenticated intake span-name/entry schema; the registered
  // concrete operation ID is separate and drives catalog metrics and filtering.
  const entry = initial ? "ats.page.load" : id.endsWith(".filter") ? "ats.page.filter" : "ats.page.navigate";
  const cx = propagation.setBaggage(context.active(), propagation.createBaggage({ "trace.entry.id": { value: entry } }));
  const span = tracer().startSpan(entry, { startTime: epoch, attributes: {
    "trace.entry.id": entry, "trace.operation.id": id, "code.file.path": definition.source.path,
    "code.function.name": definition.source.function, "code.revision": revision,
    "trace.clock.offset_ms": clock.quality().offsetMs, "trace.clock.quality": clock.quality().quality, "trace.clock.uncertainty_ms": ("uncertaintyMs" in clock.quality() ? (clock.quality() as { uncertaintyMs: number }).uncertaintyMs : 0),
    "http.route": routeTemplate(location.pathname),
  } }, cx);
  const operation: PageOperation = { id, span, context: trace.setSpan(cx, span), started, epoch, pending: 0, failed: false, sequence: ++sequence,
    route: location.pathname + location.search, deadline: setTimeout(() => finish(operation, "failure"), 30000) };
  active = operation;
  return operation;
}
function finish(operation: PageOperation, outcome: string) {
  if (active !== operation) return;
  clearTimeout(operation.deadline); clearTimeout(quiet); quiet = undefined;
  const ms = performance.now() - operation.started;
  operation.span.setAttributes({ "trace.outcome": outcome, "trace.duration_ms": ms });
  if (outcome === "failure") operation.span.setStatus({ code: SpanStatusCode.ERROR });
  operation.span.end(operation.epoch + ms);
  recent.push({ id: operation.id, traceId: operation.span.spanContext().traceId, ms, outcome });
  if (recent.length > 50) recent.shift();
  active = undefined;
}
// A page root is the single navigation in this tab. Every async request captures its
// own parent once; completing an old request can never finish a newer operation.
export function beginNavigation(url = new URL(location.href)) { if (provider) begin(surfaceOperation(url) ?? "ats.page.navigate"); }
export function beginFilter(deferred = false) { const id = surfaceOperation(); if (provider) begin(registry.operations.some(op => op.id === id + ".filter") ? id + ".filter" : "ats.page.filter").awaitingFilter = deferred; }
export function filterApplied() { if (active?.id.endsWith(".filter")) { active.awaitingFilter = false; settle(); } }
export function observePageCommit() {
  if (!provider) return;
  const route = location.pathname + location.search;
  if (!active || active.route !== route) {
    if (active) active.route = route;
    else beginNavigation();
  }
  const main = document.getElementById("main-content");
  if (main) { main.dataset.traceSurface = surfaceOperation() ?? "ats.page.navigate"; main.dataset.traceRegion = main.dataset.traceSurface; }
  settle();
}
function settle() {
  const operation = active;
  if (!operation || operation.pending || operation.awaitingFilter) { clearTimeout(quiet); quiet = undefined; return; }
  // Do not debounce forever on a grid's continuous live-region/virtualization
  // mutations. Network starts cancel this check; decorative mutations do not.
  if (quiet !== undefined) return;
  // Wait for effects and nested route components to start their requests, then
  // finish after the committed DOM has no loading state. No network-idle proxy.
  quiet = setTimeout(() => { quiet = undefined; requestAnimationFrame(() => requestAnimationFrame(() => {
    if (active !== operation || operation.pending) return;
    const main = document.querySelector("#main-content");
    if (!main || main.querySelector('[aria-busy="true"], [data-slot="skeleton"]')) return;
    // Grids keep an aria-live status region mounted for selection announcements.
    // Only actual load messages block a page; a permanent live region is not a loader.
    if ([...main.querySelectorAll('[role="status"]')].some(node => /^(Loading|Searching|Checking your session)/.test(node.textContent?.trim() ?? ""))) return;
    finish(operation, operation.failed ? "failure" : "success");
  })); }, 60);
}
export function startRequest(path: string, method: string) {
  const parent = active;
  if (!provider || !path.startsWith("/api/") || path.startsWith("/api/telemetry/")) return undefined;
  if (parent) { parent.pending++; clearTimeout(quiet); quiet = undefined; }
  const start = performance.now(), epoch = clock.now();
  const span = tracer().startSpan("ats.http.client", { kind: SpanKind.CLIENT, startTime: epoch, attributes: {
    "trace.entry.id": parent ? propagation.getBaggage(parent.context)?.getEntry("trace.entry.id")?.value ?? parent.id : "ats.http.request", "trace.operation.id": "ats.http.client",
    "http.route": routeTemplate(path.split("?")[0]), "http.request.method": method,
    "code.file.path": "frontend/src/lib/api.ts", "code.function.name": "request", "code.revision": revision,
    "trace.clock.offset_ms": clock.quality().offsetMs, "trace.clock.quality": clock.quality().quality,
  } }, parent?.context ?? context.active());
  const headers: Record<string, string> = {};
  propagation.inject(trace.setSpan(parent?.context ?? context.active(), span), headers);
  let done = false;
  return { headers, end(status: number, outcome: "success" | "failure" | "cancelled") {
    if (done) return; done = true;
    span.setAttributes({ "http.response.status_code": status, "trace.outcome": outcome });
    if (outcome === "failure") span.setStatus({ code: SpanStatusCode.ERROR });
    span.end(epoch + performance.now() - start);
    if (parent) { parent.pending--; if (outcome === "failure") parent.failed = true; }
    settle();
  } };
}
export function initializePerformance() {
  if (import.meta.env.VITE_ATS_TRACING_ENABLED !== "1") return;
  const exporter = new OTLPTraceExporter({ url: new URL("/api/telemetry/traces", location.origin).href, timeoutMillis: 4000 });
  provider = new WebTracerProvider({ resource: resourceFromAttributes({ "service.name": "ats-web", "service.version": revision }),
    spanProcessors: [new BatchSpanProcessor(exporter, { maxQueueSize: 256, maxExportBatchSize: 32, scheduledDelayMillis: 2000, exportTimeoutMillis: 4500 })] });
  provider.register({ propagator: new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] }) });
  begin(surfaceOperation() ?? "ats.page.load", true);
  // Startup calibration is independent of the user operation; failures never
  // block the UI. Recalibrate after resume/connectivity and periodically.
  clock.start();
  window.addEventListener("online", () => void clock.calibrate());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void clock.calibrate(); });
  document.addEventListener("click", event => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return;
    const anchor = event.target.closest("a[href]");
    if (anchor instanceof HTMLAnchorElement && anchor.origin === location.origin && anchor.pathname + anchor.search !== location.pathname + location.search
      && !anchor.pathname.startsWith("/api/") && !anchor.target && !(event as MouseEvent).metaKey && !(event as MouseEvent).ctrlKey) beginNavigation(new URL(anchor.href));
  }, true);
  window.addEventListener("popstate", () => beginNavigation());
  new MutationObserver(settle).observe(document.getElementById("root")!, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-busy"] });
  Object.defineProperty(window, "atsPerformance", { value: { recent: () => [...recent], state: () => ({ operation: active?.id, pending: active?.pending, failed: active?.failed }), flush: () => provider?.forceFlush(), clock: () => clock.quality() }, configurable: true });
}
