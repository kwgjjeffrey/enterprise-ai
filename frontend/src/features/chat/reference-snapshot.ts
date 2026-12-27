import { request } from "@/lib/api";
import { resolveReferences, type ObjectData, type PositionedObject } from "./semantic-objects";

// A draft preview and a send must have identical permissions and projection.
// Never reuse the preview as the send, or re-resolve a historical reference.
export function resolveDraft(fields: PositionedObject[], signal: AbortSignal) {
  return resolveReferences(fields, async references => {
    const result = await request<{ objects: ObjectData[] }>("/api/objects/resolve", {
      method: "POST", signal, invalidate: false,
      headers: { "Content-Type": "application/json" }, body: JSON.stringify({ references }),
    });
    return result.objects;
  });
}

export type Snapshot = { references: ObjectData[]; page?: string | null };
export type ReadSnapshot = (signal: AbortSignal) => Promise<Snapshot | null>;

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
