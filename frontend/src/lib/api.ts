import { embeddedTracePreview } from "./trace-preview-session";
import { startRequest } from "./performance";
import type { ScreenId } from "../screen-ids";
import { useEffect, useRef, useState } from "react";

export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

export async function request<T>(path: string, options?: RequestInit & { quietUnauthorized?: boolean; parseJson?: (text: string) => T; invalidate?: boolean; timeoutMs?: number }): Promise<T> {
  const { quietUnauthorized, parseJson, invalidate = true, timeoutMs = 15000, ...fetchOptions } = options ?? {};
  const method = options?.method ?? "GET";
  if (embeddedTracePreview && method !== "GET" && method !== "HEAD") {
    throw new ApiError("This preview is read-only.", 403);
  }
  const span = startRequest(path, method);
  const headers = new Headers(options?.headers);
  if (embeddedTracePreview) headers.set("X-ATS-Trace-Preview", "1");
  for (const [key, value] of Object.entries(span?.headers ?? {})) headers.set(key, value);
  const deadline = AbortSignal.timeout(timeoutMs);
  const signal = options?.signal ? AbortSignal.any([options.signal, deadline]) : deadline;
  let status = 0;
  try {
    const response = await fetch(path, { ...fetchOptions, headers, signal });
    status = response.status;
    if (!response.ok) {
      if (response.status === 401 && !quietUnauthorized && !path.startsWith("/api/auth/")) window.dispatchEvent(new Event("ats:session-expired"));
      const body = await response.text();
      let message = "Unable to complete this request.";
      try { message = JSON.parse(body)?.message ?? message; }
      catch { if (response.status < 500 && body) message = body; }
      throw new ApiError(message, response.status);
    }
    const data = parseJson ? parseJson(await response.text()) : await response.json() as T;
    span?.end(status, "success");
    if (invalidate && options?.method && options.method !== "GET" && options.method !== "HEAD") invalidateReads();
    return data;
  } catch (error) {
    span?.end(status, options?.signal?.aborted ? "cancelled" : "failure");
    if (deadline.aborted && !options?.signal?.aborted) throw new ApiError("The request timed out. Please retry.", 408);
    throw error;
  }
}

export function send<T>(path: string, method: "POST" | "PUT" | "PATCH", data: unknown) {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  });
}

export function useAction() {
  const locked = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  async function run(action: () => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    setPending(true);
    setError("");
    try { await action(); }
    catch (error) { setError(error instanceof Error ? error.message : "Unable to complete this request."); }
    finally { locked.current = false; setPending(false); }
  }
  return { run, pending, error };
}

type Result<T> = { key: string; data?: T; error?: string; status?: number };
const cache = new Map<string, { data: unknown; expires: number }>();
// A startup response may finish before its lazy screen mounts. Consume it once.
const startupResponses = new Map<string, { data: unknown; expires: number }>();
const flights = new Map<string, { controller: AbortController; promise: Promise<unknown>; users: number; quietUnauthorized: boolean; adopted: boolean }>();
const cacheable = (path: string) => /^\/api\/(talent|applications|jobs|leads|config|evaluators|evaluation-reasons)([/?]|$)/.test(path);
function cached(path: string | null) {
  if (!path || !cacheable(path)) return undefined;
  const value = cache.get(path);
  if (value && value.expires > Date.now()) return value.data;
  cache.delete(path);
  return undefined;
}
function remember(path: string, data: unknown) {
  if (!cacheable(path)) return;
  cache.delete(path);
  if (cache.size >= 64) cache.delete(cache.keys().next().value!);
  cache.set(path, { data, expires: Date.now() + 10000 });
}
/** Evict future reads when a mutation already returned the affected canonical records. */
export function clearReadCache() { cache.clear(); startupResponses.clear(); }
function discardPendingReads() {
  clearReadCache();
  for (const [path, flight] of flights) {
    if (path.startsWith("/api/auth/")) continue;
    flight.controller.abort();
    flights.delete(path);
  }
}

export function invalidateReads() {
  // A response from before the mutation must not refill the cache.
  discardPendingReads();
  window.dispatchEvent(new Event("ats:reads-invalidated"));
}
window.addEventListener("ats:session-expired", discardPendingReads);

function acquire(path: string, quietUnauthorized = false) {
  if (!quietUnauthorized) {
    const startup = startupResponses.get(path);
    startupResponses.delete(path);
    if (startup && startup.expires > performance.now()) {
      return { promise: Promise.resolve(startup.data), quietUnauthorized: false, release() {} };
    }
  }
  let flight = flights.get(path);
  if (!flight || flight.controller.signal.aborted) {
    const controller = new AbortController();
    const created = { controller, users: 0, quietUnauthorized, adopted: !quietUnauthorized, promise: Promise.resolve() as Promise<unknown> };
    created.promise = request(path, { signal: controller.signal, quietUnauthorized }).then(data => {
      if (!controller.signal.aborted) {
        remember(path, data);
        if (quietUnauthorized && !created.adopted && !cacheable(path)) {
          const response = { data, expires: performance.now() + 2000 };
          startupResponses.set(path, response);
          window.setTimeout(() => {
            if (startupResponses.get(path) === response) startupResponses.delete(path);
          }, 2000);
        }
      }
      return data;
    }).finally(() => { if (flights.get(path) === created) flights.delete(path); });
    flights.set(path, created);
    flight = created;
  }
  if (!quietUnauthorized) flight.adopted = true;
  flight.users++;
  const owned = flight;
  return { promise: owned.promise, quietUnauthorized: owned.quietUnauthorized, release() {
    owned.users--;
    // React can replace a consumer within the same commit. Do not abort the
    // shared request while another consumer still needs it.
    queueMicrotask(() => { if (!owned.users) { owned.controller.abort(); if (flights.get(path) === owned) flights.delete(path); } });
  } };
}

export function useApi<T>(path: string | null, initial?: T) {
  const [firstPath] = useState(initial === undefined ? null : path);
  const [result, setResult] = useState<Result<T> | null>(() =>
    firstPath ? { key: firstPath + "#0", data: initial } : null,
  );
  const [attempt, setAttempt] = useState(0);
  const key = path + "#" + attempt;
  const hit = cached(path) as T | undefined;
  useEffect(() => {
    // A business write must not reload AuthGate and unmount the active editor.
    if (path?.startsWith("/api/auth/")) return;
    const refresh = () => setAttempt(value => value + 1);
    window.addEventListener("ats:reads-invalidated", refresh);
    return () => window.removeEventListener("ats:reads-invalidated", refresh);
  }, [path]);
  useEffect(() => {
    if (!path || (path === firstPath && attempt === 0 && result?.key === key)) return;
    const data = cached(path) as T | undefined;
    if (data !== undefined) { setResult({ key, data }); return; }
    let live = true;
    const flight = acquire(path);
    flight.promise.then(data => {
      if (live) setResult({ key, data: data as T });
    }).catch(error => {
      if (live && flight.quietUnauthorized && error instanceof ApiError && error.status === 401) window.dispatchEvent(new Event("ats:session-expired"));
      if (live && error?.name !== "AbortError") setResult({ key,
        status: error instanceof ApiError ? error.status : undefined,
        error: error instanceof ApiError ? error.message : "Could not reach the ATS service.",
      });
    });
    return () => { live = false; flight.release(); };
  }, [path, key, attempt, firstPath]);

  const current = result?.key === key ? result : hit === undefined ? undefined : { data: hit };
  return {
    data: current?.data,
    error: current && "error" in current ? current.error : undefined,
    status: current && "status" in current ? current.status : undefined,
    loading: Boolean(path) && !current,
    setData: (data: T) => { if (path) remember(path, data); setResult({ key, data }); },
    retry: () => { if (path) { cache.delete(path); startupResponses.delete(path); } setAttempt(value => value + 1); },
  };
}

/** Start the ordinary protected page GET alongside AuthGate's session GET.
 * Responses still require normal server authentication and are only mounted
 * after AuthGate approves the session. Anonymous speculative 401s do not restart
 * session checking. A mounted consumer still handles session expiry normally.
 */
export function prefetchInitialPage(screen?: ScreenId) {
  if (window.location.search && screen !== "semantics") return;
  const paths: Record<string, string[]> = {
    "semantics": ["/api/semantics/workspace/index", "/api/user-tables"],
    "application-list": ["/api/applications?"],
    "talent-list": ["/api/talent?", "/api/talent/facets"],
    "job-list": ["/api/jobs?"],
    "lead-list": ["/api/leads?"],
  };
  for (const path of paths[screen ?? ""] ?? []) {
    const flight = acquire(path, true);
    void flight.promise.catch(() => {}).finally(flight.release);
  }
}
