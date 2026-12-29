import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, request } from "@/lib/api";
import { useOfficeEvents } from "@/lib/office-events";
import { embeddedTracePreview } from "@/lib/trace-preview-session";
import type { WorkbookStore } from "./store";
import { area, type Area } from "./model";

interface Participant {
  userId: string;
  name: string;
  tabId: string;
  range: string;
}
interface Response {
  revision: number;
  participants: Participant[];
}
type Action = "move" | "refresh" | "leave";
const empty: Participant[] = [];
const colors = ["#8353b2", "#296cc4", "#b8522c", "#b13878", "#167b84", "#8b6c18"];
export function selectionColor(id: string) {
  let index = 0;
  for (const char of id) index = (index * 31 + char.charCodeAt(0)) >>> 0;
  return colors[index % colors.length];
}

export type Cursor = Participant & { area: Area; color: string };

// Positions are ephemeral and independent of saved values. Reuse the existing
// authenticated socket for hints, then read through the editor-only endpoint.
export function useSheetPresence(store: WorkbookStore, ready: boolean, tabId: string, range: string) {
  const book = store.meta;
  const enabled = Boolean(
    ready &&
    !embeddedTracePreview &&
    book &&
    !book.archived &&
    book.role !== "viewer" &&
    book.members.some((member) => member.role === "editor"),
  );
  const [peers, setPeers] = useState<Participant[]>(empty);
  const position = useRef({ tabId, range });
  const schedule = useRef<((claim: boolean) => void) | undefined>(undefined);
  useOfficeEvents(
    "sheet-presence",
    (id) => {
      if (!id || id === store.id) schedule.current?.(false);
    },
    enabled,
  );
  useEffect(() => {
    position.current = { tabId, range };
    schedule.current?.(true);
  }, [tabId, range]);
  useEffect(() => {
    if (!enabled) {
      setPeers(empty);
      return;
    }
    const path = "/api/sheets/" + encodeURIComponent(store.id) + "/presence";
    const clientId = crypto.randomUUID();
    let disposed = false;
    let suspended = false;
    let pending = false;
    let claim = false;
    let dirty = false;
    let published = false;
    let lastRequest = 0;
    let firstRefresh = true;
    let others = 0;
    let timer: number | undefined;
    let heartbeat: number | undefined;
    const write = (action: Action) =>
      request<Response>(path, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, action, ...(action === "leave" ? {} : position.current) }),
        invalidate: false,
        quietUnauthorized: true,
        keepalive: action === "leave",
        timeoutMs: 5500,
      });
    const hidden = () => disposed || suspended || document.hidden || !navigator.onLine;
    const clear = () => {
      clearTimeout(timer);
      clearTimeout(heartbeat);
      timer = heartbeat = undefined;
      dirty = claim = false;
      if (!disposed) setPeers(empty);
      if (published && !pending) {
        published = false;
        void write("leave").catch(() => {});
      }
    };
    const queue = (move: boolean) => {
      if (hidden()) return;
      claim ||= move;
      dirty = true;
      if (pending || timer !== undefined) return;
      // Coalesce repeated arrow keys and drag events. Large groups pull the
      // latest positions together instead of issuing one read per cursor.
      const interval = claim ? 320 : Math.min(2000, 350 + others * 45);
      timer = window.setTimeout(() => void flush(), Math.max(85, lastRequest + interval - Date.now()));
    };
    async function flush() {
      timer = undefined;
      if (hidden()) return clear();
      pending = published = true;
      lastRequest = Date.now();
      const action = claim ? "move" : "refresh";
      dirty = claim = false;
      clearTimeout(heartbeat);
      try {
        const data = await write(action);
        if (hidden()) return;
        others = data.participants.length;
        setPeers((old) => {
          const next = data.participants;
          return old.length === next.length &&
            old.every(
              (p, i) =>
                p.userId === next[i].userId &&
                p.name === next[i].name &&
                p.tabId === next[i].tabId &&
                p.range === next[i].range,
            )
            ? old
            : next;
        });
        if (store.meta && data.revision > store.meta.revision) void store.refresh();
      } catch (e) {
        if (hidden()) return;
        setPeers(empty);
        if (e instanceof ApiError && [401, 403, 404, 409].includes(e.status)) {
          published = false;
          void store.refresh();
        }
      } finally {
        pending = false;
        if (hidden()) clear();
        else if (dirty) queue(claim);
        else {
          // Two simultaneous joins can both commit before either transaction
          // sees the other. Reconcile once without waiting for the heartbeat.
          heartbeat = window.setTimeout(() => queue(false), firstRefresh && !others ? 1250 : 8500);
          firstRefresh = false;
        }
      }
    }
    const wake = () => {
      suspended = false;
      if (hidden()) clear();
      else queue(true);
    };
    const sleep = () => {
      suspended = true;
      clear();
    };
    schedule.current = queue;
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("pagehide", sleep);
    window.addEventListener("pageshow", wake);
    window.addEventListener("offline", sleep);
    window.addEventListener("online", wake);
    queue(true);
    return () => {
      disposed = true;
      schedule.current = undefined;
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("pagehide", sleep);
      window.removeEventListener("pageshow", wake);
      window.removeEventListener("offline", sleep);
      window.removeEventListener("online", wake);
      clear();
    };
  }, [store, enabled]);

  // Drop a revoked person in the same render as the workbook ACL update.
  const participants = useMemo(() => {
    if (!enabled || !book) return empty;
    const editors = new Set([
      book.ownerId,
      ...book.members.filter((m) => m.role === "editor").map((m) => m.id),
    ]);
    const tabs = new Set(book.tabs.map((t) => t.id));
    return peers.filter((p) => editors.has(p.userId) && tabs.has(p.tabId));
  }, [book, enabled, peers]);
  const cursors = useMemo<Cursor[]>(
    () =>
      participants
        .filter((p) => p.tabId === tabId)
        .map((p) => ({
          ...p,
          area: area(p.range),
          color: selectionColor(p.userId),
        })),
    [participants, tabId],
  );
  return { participants, cursors };
}
