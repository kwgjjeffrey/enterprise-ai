import { useEffect, useRef, useSyncExternalStore } from "react";
import { embeddedTracePreview } from "./trace-preview-session";

type Topic = "folders" | "messages" | "docs" | "sheets" | "tasks" | "sheet-presence" | "calendar" | "people";
type Status = "connecting" | "online" | "recovering" | "offline";
type Receiver = (id: string | null) => void;
type Observer = { topic: Topic; receive: Receiver };

// One read-only connection per tab. All data comes from the authenticated
// resource endpoints, including catch-up after a reconnect or dropped event.
const observers = new Set<Observer>();
const listeners = new Set<() => void>();
let socket: WebSocket | undefined;
let reconnect: number | undefined;
let reconcile: number | undefined;
let failures = 0;
let status: Status = "connecting";

function setStatus(next: Status) {
  if (status === next) return;
  status = next;
  listeners.forEach((listener) => listener());
}

function catchUp() {
  if (!document.hidden && navigator.onLine) {
    for (const observer of observers) observer.receive(null);
  }
}

// A local save receipt is also a refresh hint. The authenticated resource
// remains authoritative even if the socket is reconnecting.
export function notifyOfficeChange(topic: Topic, id: string) {
  for (const observer of observers) {
    if (observer.topic === topic) observer.receive(id);
  }
}

function connect() {
  clearTimeout(reconnect);
  if (socket || !observers.size || embeddedTracePreview) return;
  if (!navigator.onLine) {
    setStatus("offline");
    return;
  }
  const url = new URL("/api/events", location.href);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  const active = new WebSocket(url);
  socket = active;
  active.onmessage = (event) => {
    if (socket !== active) return;
    const change = JSON.parse(event.data);
    if (change.topic === "sync") {
      failures = 0;
      setStatus("online");
      catchUp();
      return;
    }
    if (typeof change.id === "string") notifyOfficeChange(change.topic, change.id);
  };
  active.onclose = () => {
    if (socket !== active) return;
    socket = undefined;
    setStatus(navigator.onLine ? "recovering" : "offline");
    const delay = Math.min(20_000, 500 * 2 ** Math.min(6, failures++));
    reconnect = window.setTimeout(connect, delay * (0.8 + Math.random() * 0.4));
  };
}

function offline() {
  setStatus("offline");
  socket?.close();
}
function wake() {
  if (document.hidden) return;
  if (socket?.readyState === WebSocket.OPEN) catchUp();
  else connect();
}

function observe(observer: Observer) {
  observers.add(observer);
  if (observers.size === 1 && reconcile === undefined) {
    failures = 0;
    setStatus(navigator.onLine ? "connecting" : "offline");
    window.addEventListener("online", wake);
    window.addEventListener("offline", offline);
    document.addEventListener("visibilitychange", wake);
    // Listen and notify are hints. Recover from a missed PG notification, a
    // suspended tab, or a network which allows HTTP but blocks WebSockets.
    let intervals = 0;
    reconcile = window.setInterval(() => {
      // A healthy WebSocket can outlive a gap in the database listener.
      if (status !== "online" || ++intervals >= 10) {
        intervals = 0;
        catchUp();
      }
    }, 12_000);
    connect();
  }
  return () => {
    observers.delete(observer);
    queueMicrotask(() => {
      if (observers.size) return;
      clearTimeout(reconnect);
      clearInterval(reconcile);
      reconcile = undefined;
      socket?.close();
      socket = undefined;
      window.removeEventListener("online", wake);
      window.removeEventListener("offline", offline);
      document.removeEventListener("visibilitychange", wake);
    });
  };
}

export function useOfficeEvents(topic: Topic, receive: Receiver, enabled = true) {
  const current = useRef(receive);
  current.current = receive;
  useEffect(() => {
    if (enabled) return observe({ topic, receive: (id) => current.current(id) });
  }, [topic, enabled]);
}

export function useOfficeConnection() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    () => status,
  );
}
