import { createContext, useContext, useEffect, useState } from "react";
import type { InitialRead } from "@/features/auth/AuthGate";
import { request } from "./api";
import { pageAccess } from "./page-transition";

export const libraryPath = (q: string, scope: string, kind: string, offset: number) =>
  "/api/workspace/files?" + new URLSearchParams({ q, scope, kind, offset: String(offset) });

function resource(uri: string) {
  if (uri === "/docs") return libraryPath("", "all", "all", 0);
  const id = /^\/docs\/([a-f0-9-]{36})$/.exec(uri)?.[1];
  if (id) return "/api/docs/" + id + "?since=0";
}

// A focus or deliberate hover can begin ONE exact navigation. No persistent
// grant, document cache or authorization data in history. The enclosing
// Workspace is keyed to the authenticated actor.
function prepare(uri: string, path: string) {
  const control = new AbortController();
  const { signal } = control;
  const decision = pageAccess(uri, signal);
  const data = request(path, { signal, quietUnauthorized: true });
  // An abandoned intent has no consumer.
  void decision.catch(() => {});
  void data.catch(() => {});
  return { uri, path, decision, data, control };
}
type Intent = ReturnType<typeof prepare>;

function createIntent() {
  let waiting: Intent | undefined;
  let delay: number | undefined;
  let expiry: number | undefined;
  function discard() {
    clearTimeout(delay);
    clearTimeout(expiry);
    waiting?.control.abort();
    waiting = undefined;
  }
  function hint(uri: string, immediate = false) {
    if (waiting?.uri === uri || document.hidden || !navigator.onLine) return;
    const path = resource(uri);
    if (!path) return;
    discard();
    const begin = () => {
      waiting = prepare(uri, path);
      expiry = window.setTimeout(discard, 1800);
    };
    if (immediate) begin();
    else delay = window.setTimeout(begin, 90);
  }
  function take(uri: string) {
    const match = waiting?.uri === uri ? waiting : undefined;
    if (match) waiting = undefined;
    discard();
    return match;
  }
  return {
    discard,
    take,
    invalidate(id: string | null) {
      if (waiting && (!id || waiting.uri === "/docs" || waiting.uri === "/docs/" + id)) discard();
    },
    intent(uri: string) {
      return {
        onPointerEnter: () => hint(uri),
        onPointerLeave: () => clearTimeout(delay),
        onPointerDown: () => hint(uri, true),
        onFocus: () => hint(uri, true),
      };
    },
  };
}

export const DocsIntent = createContext<ReturnType<typeof createIntent> | null>(null);
export function useDocsIntent() {
  return useContext(DocsIntent)?.intent;
}

export function useDocsNavigation() {
  const [intent] = useState(createIntent);
  useEffect(() => {
    const cancel = intent.discard;
    window.addEventListener("ats:session-expired", cancel);
    window.addEventListener("offline", cancel);
    document.addEventListener("visibilitychange", cancel);
    return () => {
      cancel();
      window.removeEventListener("ats:session-expired", cancel);
      window.removeEventListener("offline", cancel);
      document.removeEventListener("visibilitychange", cancel);
    };
  }, [intent]);
  return intent;
}

// A committed navigation owns the flight until its consumer mounts, even
// when a cold editor download lasts longer than the speculative intent.
// One read per visit. History traversal, retry and another user all start fresh.
export function docsVisit(initial?: InitialRead) {
  let flight: Intent | undefined;
  let invalid = false;
  return {
    restoreFocus() {
      if (!initial?.focusedFile) return;
      const path = initial.focusedFile;
      initial.focusedFile = undefined;
      if (document.activeElement !== document.body) return;
      for (const link of document.querySelectorAll<HTMLAnchorElement>("a.docs-row")) {
        if (link.pathname === path) {
          link.focus();
          break;
        }
      }
    },
    hasEntry(path: string) {
      return !invalid && initial?.path === path && initial.data !== undefined;
    },
    start(uri: string, intent: ReturnType<typeof createIntent>) {
      const path = resource(uri);
      if (!path) return;
      flight = intent.take(uri) ?? prepare(uri, path);
      invalid = false;
      return flight.decision;
    },
    take<T>(path: string, signal: AbortSignal) {
      const pending = flight;
      flight = undefined;
      const value = initial?.path === path ? initial.data : undefined;
      if (initial) initial.data = undefined;
      if (pending && !invalid && pending.path === path) {
        signal.addEventListener("abort", () => pending.control.abort(), { once: true });
        return pending.data as Promise<T>;
      }
      pending?.control.abort();
      if (!invalid && value !== undefined) return Promise.resolve(value as T);
    },
    invalidate(id: string) {
      if (
        [flight?.path, initial?.path].some(
          (path) => path?.startsWith("/api/workspace/files?") || path?.startsWith("/api/docs/" + id + "?"),
        )
      )
        invalid = true;
    },
    dispose() {
      if (initial) initial.data = undefined;
      flight?.control.abort();
      flight = undefined;
    },
  };
}
export const DocsVisit = createContext<ReturnType<typeof docsVisit> | undefined>(undefined);
export function useDocsVisit() {
  return useContext(DocsVisit);
}
