import type { MessageText } from "@/components/office-references/model";
import type { NativeSession } from "@/features/chat/page-bridge";
import { address, upload, write, type Message, type Timeline } from "./model";

export type Draft = MessageText & { replyTo: string; file?: File; parent?: Message };
export type Receipt = { id: string; roomId: string; seq: number };
type Post = MessageText & { replyTo: string | null; identity: "self" | "agent"; origin?: NativeSession };

export async function deliver(
  id: string,
  post: Post,
  clientId: string,
  file?: File,
  contact?: string,
  signal?: AbortSignal,
) {
  const attachment = file ? await upload(file) : undefined;
  signal?.throwIfAborted();
  const receipt = await write<Receipt>(
    address(id) + "/send",
    { ...post, attachment, clientId },
    "POST",
    contact,
    signal,
  );
  if (receipt.roomId !== id || !receipt.id || !Number.isSafeInteger(receipt.seq))
    throw new Error("Unexpected delivery receipt. Check this chat before retrying.");
  return receipt;
}

export type Outgoing = Draft & {
  clientId: string;
  state: "queued" | "sending" | "sent" | "failed";
  receipt?: Receipt;
  error?: string;
  resolve: (receipt: Receipt) => void;
  reject: (error: unknown) => void;
};

// Each sender in a room has a FIFO. No other conversation waits on its
// connection or attachment upload. A retry always reuses the identical ID.
export class Deliveries {
  items: Outgoing[] = [];
  private active?: { item: Outgoing; controller: AbortController };
  private paused = false;
  private restored = false;
  constructor(
    readonly roomId: string,
    readonly sender: string,
    readonly contact: string | undefined,
    private storageKey: string,
    private notify: () => void,
  ) {}

  // Text can survive an interrupted tab refresh. Attachments stay in memory.
  // Recovered sends wait for an explicit retry, after matching server echoes.
  private changed() {
    if (this.restored) {
      try {
        const unconfirmed = this.items
          .filter((item) => !item.file && item.state !== "sent")
          .map(({ body, references, clientId, replyTo }) => ({ body, references, clientId, replyTo }));
        if (unconfirmed.length) sessionStorage.setItem(this.storageKey, JSON.stringify(unconfirmed));
        else sessionStorage.removeItem(this.storageKey);
      } catch {
        /* Memory and the leave guard remain available. */
      }
    }
    this.notify();
  }
  private restore() {
    if (this.restored) return;
    this.restored = true;
    try {
      const saved = JSON.parse(sessionStorage.getItem(this.storageKey) ?? "[]");
      if (!Array.isArray(saved)) return;
      for (const row of saved) {
        if (
          !row ||
          typeof row.body !== "string" ||
          typeof row.clientId !== "string" ||
          !/^[a-f0-9-]{36}$/.test(row.clientId) ||
          typeof row.replyTo !== "string"
        )
          continue;
        this.items.push({
          body: row.body,
          references: row.references,
          clientId: row.clientId,
          replyTo: row.replyTo,
          state: "failed",
          error: "Delivery unconfirmed.",
          resolve: () => {},
          reject: () => {},
        });
      }
    } catch {
      /* A malformed local entry cannot initiate a send. */
    }
  }
  send(draft: Draft) {
    return new Promise<Receipt>((resolve, reject) => {
      this.items.push({ ...draft, clientId: crypto.randomUUID(), state: "queued", resolve, reject });
      void this.next();
      this.changed();
    });
  }
  private async next() {
    if (this.active || this.paused) return;
    const item = this.items.find((it) => it.state !== "sent");
    if (!item || item.state !== "queued") return;
    const controller = new AbortController();
    const active = (this.active = { item, controller });
    item.state = "sending";
    this.changed();
    try {
      const post: Post = { body: item.body, references: item.references, identity: "self", replyTo: item.replyTo || null };
      item.receipt = await deliver(
        this.roomId,
        post,
        item.clientId,
        item.file,
        this.contact,
        controller.signal,
      );
      item.state = "sent";
      item.resolve(item.receipt);
    } catch (failure) {
      item.reject(failure);
      item.state = "failed";
      item.error =
        controller.signal.aborted || failure instanceof TypeError
          ? "Delivery unconfirmed."
          : failure instanceof Error
            ? failure.message
            : "Unable to send.";
    } finally {
      if (this.active === active) this.active = undefined;
      this.changed();
      void this.next();
    }
  }
  retry(item: Outgoing) {
    if (item.state !== "failed" || !this.items.includes(item)) return;
    item.state = "queued";
    item.error = undefined;
    void this.next();
  }
  discard(item: Outgoing) {
    if (item.state !== "failed" && item.state !== "queued") return;
    item.reject(new Error("Message discarded."));
    this.items = this.items.filter((other) => item !== other);
    this.changed();
    void this.next();
  }
  reconcile(data: Timeline) {
    if (this.roomId !== data.id || !data.members.some((member) => member.id === this.sender)) return;
    const before = this.items.length;
    this.restore();
    if (!this.items.length) return;
    // The realtime event can arrive before the HTTP response, or the
    // response can be lost entirely. Never guess from a timestamp or body.
    const remaining = this.items.filter((item) => {
      const echo = data.items.find(
        (m) => m.senderId === this.sender && (m.id === item.receipt?.id || m.clientId === item.clientId),
      );
      if (echo) {
        item.resolve({ id: echo.id, roomId: data.id, seq: echo.seq });
        if (this.active?.item === item) this.active = undefined;
      }
      return !echo && !(item.receipt && !data.later && data.lastSeq >= item.receipt.seq);
    });
    if (remaining.length === this.items.length && before === this.items.length) return;
    this.items = remaining;
    this.changed();
    void this.next();
  }
  pause() {
    this.paused = true;
    this.active?.controller.abort();
    for (const item of this.items) {
      if (item.state === "queued") {
        item.state = "failed";
        item.error = "Not sent.";
        item.reject(new Error(item.error));
      }
    }
  }
  resume() {
    this.paused = false;
  }
  forget() {
    this.pause();
    this.restored = false;
    try {
      sessionStorage.removeItem(this.storageKey);
    } catch {
      /* Optional storage. */
    }
  }
}
