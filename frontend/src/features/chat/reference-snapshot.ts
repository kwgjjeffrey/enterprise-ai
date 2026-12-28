import { request } from "@/lib/api";
import { resolveReferences, type ObjectData, type PositionedObject } from "./semantic-objects";

export type Snapshot = { references: ObjectData[]; readings?: ObjectData[]; page?: string | null };
export type ReadSnapshot = (signal: AbortSignal) => Promise<Snapshot | null>;

// The resolver returns text alongside the authorized objects in the SAME
// request. The inspector shows the rich objects, the model receives readings.
// A pre-text server or a JSON-only additionalContext client keeps the old format.
export async function resolveDraft(fields: PositionedObject[], signal: AbortSignal, readable: boolean): Promise<Snapshot> {
  const detailed = fields.some(field => field.object.include);
  if (!readable && detailed) throw new Error("Reconnect to send the selected reference details.");
  const texts = new Map<string, string>();
  const references = await resolveReferences(fields, async references => {
    const result = await request<{ objects: ObjectData[]; readings?: string[] }>("/api/objects/resolve", {
      method: "POST", signal, invalidate: false,
      headers: { "Content-Type": "application/json", ...(readable && {"X-Reference-Text":"1"}),
        "X-Client-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" },
      body: JSON.stringify({ references }),
    });
    if (detailed && !result.readings) throw new Error("This connection cannot send the selected reference details.");
    if (readable && result.readings !== undefined) {
      if (result.readings.length !== references.length) throw new Error("Incomplete reference text.");
      references.forEach(({path}, i) => {
        const body = result.readings?.[i];
        if (typeof body !== "string" || !body.startsWith(path + "\n")) throw new Error("A reference changed. Please retry.");
        texts.set(path, body);
      });
    }
    return result.objects;
  });
  if (!readable || references.some(row => row.type !== "asset" && !texts.has(row.path))) return {references};
  const readings = references.map(({path, type, name, assetType, occurrence}) => {
    // Static catalog mentions and local occurrence choices are the only
    // client-supplied fields. Never replace the API's authorized body.
    let text = type === "asset" ? path + "\n" + [assetType, name].filter(Boolean).join(" · ") : texts.get(path)!;
    if (type === "event" && occurrence && typeof occurrence === "object" && "startsAt" in occurrence && "endsAt" in occurrence) {
      text += "\nOccurrence  " + occurrence.startsAt + " – " + occurrence.endsAt;
    }
    return {type: "agentText", path, text};
  });
  return {references, readings};
}

// Each closure belongs to exactly one replayed item on its original socket.
// Cache only successful reads, and only while this message remains mounted.
export function historyReader(socket: WebSocket, threadId: string, messageId: string): ReadSnapshot {
  let cached: Snapshot | null = null;
  return signal => {
    if (cached) return Promise.resolve(cached);
    return new Promise((resolve, reject) => {
      const requestId = crypto.randomUUID();
      const timeout = window.setTimeout(failed, 8000);
      function cleanup() {
        window.clearTimeout(timeout);
        signal.removeEventListener("abort", failed);
        socket.removeEventListener("close", failed);
        socket.removeEventListener("message", receive);
      }
      function failed() {
        cleanup();
        reject(new Error("Could not read this message from the local agent."));
      }
      function receive({ data }: MessageEvent) {
        const event = JSON.parse(data);
        if (event.type !== "reference.data" || event.requestId !== requestId) return;
        cleanup();
        cached = Array.isArray(event.snapshot?.references) ? event.snapshot : null;
        resolve(cached);
      }
      if (socket.readyState !== WebSocket.OPEN || signal.aborted) return failed();
      signal.addEventListener("abort", failed);
      socket.addEventListener("close", failed);
      socket.addEventListener("message", receive);
      try {
        socket.send(JSON.stringify({type: "reference.read", requestId, threadId, messageId}));
      } catch {
        failed();
      }
    });
  };
}
