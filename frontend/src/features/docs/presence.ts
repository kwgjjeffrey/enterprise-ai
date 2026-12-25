import { useEffect, useState } from "react";
import { applyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import { ApiError } from "@/lib/api";
import type { DocumentSync } from "./collaboration";
import { write, type Participant } from "./network";

const colors = ["#24756c", "#6272bd", "#bd6440", "#9162b3", "#2b74ac", "#9a5579", "#7c712f"];
export function userColor(id: string) {
  let index = 0;
  for (const char of id) index = (index * 31 + char.charCodeAt(0)) >>> 0;
  return colors[index % colors.length];
}

function publish(sync: DocumentSync, participants: Participant[]) {
  const { awareness } = sync;
  const current = Array.from(awareness.getStates().keys());
  const remaining = new Set(participants.map((p) => p.clientId));
  const left = current.filter((id) => id !== awareness.clientID && !remaining.has(id));
  if (left.length) removeAwarenessStates(awareness, left, sync);
  if (!participants.length) return;
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, participants.length);
  for (const p of participants) {
    encoding.writeVarUint(encoder, p.clientId);
    encoding.writeVarUint(encoder, (awareness.meta.get(p.clientId)?.clock ?? 0) + 1);
    encoding.writeVarString(
      encoder,
      JSON.stringify({
        cursor: p.position,
        user: { name: p.name, color: userColor(p.userId) },
      }),
    );
  }
  applyAwarenessUpdate(awareness, encoding.toUint8Array(encoder), sync);
}

/** Presence is best effort. It never blocks content saves or publishes someone
 * else's identity. The server rechecks membership on every heartbeat. */
export function usePresence(sync: DocumentSync, enabled: boolean) {
  const [peers, setPeers] = useState<Participant[]>([]);
  useEffect(() => {
    if (!enabled) {
      setPeers([]);
      publish(sync, []);
      return;
    }
    const { awareness } = sync;
    const path = sync.path + "/presence";
    const base = { clientId: awareness.clientID, generation: sync.receipt.generation };
    let stopped = false,
      busy = false;
    let next = 0;
    let timer: number;
    const schedule = (ms: number) => {
      if (stopped || busy || (next && next <= performance.now() + ms)) return;
      window.clearTimeout(timer);
      next = performance.now() + ms;
      timer = window.setTimeout(tick, ms);
    };
    async function tick() {
      next = 0;
      if (stopped || busy || document.hidden || !navigator.onLine) return;
      busy = true;
      let delay = 4000;
      try {
        const result = await write<{ participants: Participant[]; revision: number; accessRevision: number }>(
          path,
          "PUT",
          { ...base, position: awareness.getLocalState()?.cursor ?? null },
        );
        if (!stopped) {
          const { info } = sync.snapshot();
          if (result.revision > info.revision || result.accessRevision > info.accessRevision) sync.notify();
          publish(sync, result.participants);
          setPeers((previous) => (previous.length || result.participants.length ? result.participants : previous));
          if (result.participants.length) delay = 1300;
        }
      } catch (error) {
        if (!stopped && error instanceof ApiError && [403, 404, 409].includes(error.status)) sync.notify();
      } finally {
        busy = false;
        schedule(delay);
      }
    }
    const changed = (_event: unknown, origin: unknown) => {
      if (origin === "local") schedule(450);
    };
    const wake = () => {
      if (!document.hidden) schedule(0);
    };
    awareness.on("change", changed);
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", wake);
    schedule(0);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      awareness.off("change", changed);
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", wake);
      const state = sync.snapshot();
      if (navigator.onLine && !state.superseded && !state.info.archived && state.blocked !== "denied") {
        void write(path, "PUT", { ...base, leave: true }, { keepalive: true }).catch(() => {});
      }
    };
  }, [sync, enabled]);
  return peers;
}
