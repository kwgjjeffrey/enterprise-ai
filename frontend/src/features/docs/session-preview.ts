import type { NativeSession } from "../chat/page-bridge";
import { readableTitle } from "../chat/semantic-objects";
import { threadTitle, userText } from "../chat/office-context";

export type Agent = NativeSession["agent"];
export type Thread = { id: string; title: string };
export type SessionPreview = { threads: Thread[]; messages: { author: string; text: string }[] };
export const validThread = (id: string) => /^[A-Za-z0-9_.:-]{1,200}$/.test(id);
const unavailable = "Connect the local assistant to see sessions on this device.";

// An isolated, read-only connection cannot switch or resume the active chat.
// No page bridge, context, turn, local path, attachment or tool call is sent.
// Never follow a document-provided locator unless the daemon lists it first.
export function sessionPreview(agent: Agent, signal: AbortSignal, id?: string): Promise<SessionPreview> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const url = new URL(import.meta.env.VITE_ATS_DAEMON_URL || "ws://127.0.0.1:4184/api/chat", location.href);
    url.searchParams.set("tabId", crypto.randomUUID());
    url.searchParams.set("agent", agent);
    const socket = new WebSocket(url);
    let threads: Thread[] = [];
    const messages: SessionPreview["messages"] = [];
    let reading = false;
    const abort = () => finish("Cancelled.");
    const timer = window.setTimeout(() => finish("The assistant took too long to respond."), 30000);
    function finish(error?: string) {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      socket.onclose = socket.onerror = socket.onmessage = null;
      socket.close();
      if (error) reject(new Error(error));
      else resolve({ threads, messages });
    }
    signal.addEventListener("abort", abort, { once: true });
    socket.onclose = socket.onerror = () => finish(unavailable);
    socket.onmessage = ({ data }) => {
      try {
        const event = JSON.parse(data);
        if (event.type === "ready") {
          if (!event.authenticated) return finish(unavailable);
          socket.send(JSON.stringify({ type: "list" }));
        } else if (event.type === "threads" && !reading) {
          threads = (event.threads as Thread[])
            .filter((t) => validThread(t.id))
            .map((t) => ({ id: t.id, title: readableTitle(threadTitle(t.title)) || "New chat" }));
          if (!id) return finish();
          if (!threads.some((t) => t.id === id)) return finish("This session is unavailable on this device.");
          reading = true;
          socket.send(JSON.stringify({ type: "read", threadId: id }));
        } else if (["listError", "historyError", "error"].includes(event.type))
          finish("Could not read the local session.");
        else if (reading && event.threadId === id) {
          if (event.type === "historyDone") return finish();
          if (event.type !== "historyItem") return;
          const { role, content } = event.message;
          if (role !== "user" && role !== "assistant") return;
          const raw = content
            .filter((p: { type: string }) => p.type === "text")
            .map((p: { text: string }) => p.text)
            .join("\n");
          const text = (role === "user" ? readableTitle(userText(raw)) : raw).trim();
          if (text)
            messages.push({
              author: role === "user" ? "You" : "Assistant",
              text: text.length > 600 ? text.slice(0, 600) + "…" : text,
            });
          if (messages.length > 4) messages.shift();
        }
      } catch {
        finish("Could not read the local session.");
      }
    };
  });
}
