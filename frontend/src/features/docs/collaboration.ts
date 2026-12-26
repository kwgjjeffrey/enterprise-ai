import * as Y from "yjs";
import { yDocToProsemirrorJSON } from "@tiptap/y-tiptap";
import { Awareness } from "y-protocols/awareness";
import { ApiError, request } from "@/lib/api";
import { forget, record, type JournalEntry } from "./journal";
import type { docsVisit } from "@/lib/docs-navigation";
import { readOpening, type Opening } from "./opening";
import {
  documentPath,
  errorMessage,
  fromBase64,
  toBase64,
  write,
  type DocumentInfo,
  type Receipt,
  type Replica,
} from "./network";

type SyncState = {
  info: DocumentInfo;
  dirty: boolean;
  storageUnavailable: boolean;
  error: string;
  blocked?: "denied" | "conflict" | "invalid";
  superseded?: boolean;
  previousDrafts: JournalEntry[];
};
type Batch = { operationId: string; entries: JournalEntry[]; update: string };

const envelope = ({ snapshot: _snapshot, updates: _updates, ...metadata }: Replica) => metadata;
const canWrite = (info: DocumentInfo) => info.role !== "viewer" && !info.archived;

/**
 * One replica per mounted editor. All reads and writes share one serial queue.
 * The server returns every missed edit through the revision it acknowledges,
 * so racing a notification never advances the cursor past another author.
 */
export class DocumentSync {
  readonly doc = new Y.Doc();
  readonly awareness = new Awareness(this.doc);
  private current: SyncState;
  private listeners = new Set<() => void>();
  private scope: string;
  private queue: JournalEntry[] = [];
  private sending?: Batch;
  private running?: Promise<void>;
  private needsRead = false;
  private closed = false;
  private timer?: number;
  private failures = 0;
  private pendingWrites = new Set<Promise<void>>();

  private constructor(info: Replica, userId: string, rows: JournalEntry[], storageUnavailable: boolean) {
    const previousDrafts = rows.filter((row) => row.generation !== info.generation);
    this.scope = JSON.stringify([userId, info.id]);
    this.current = { info: envelope(info), storageUnavailable, previousDrafts, dirty: false, error: "" };
    if (!info.snapshot) throw new Error("Missing document snapshot.");
    Y.applyUpdate(this.doc, fromBase64(info.snapshot), this);
    const outstanding = rows.filter((row) => row.generation === info.generation);
    if (outstanding.length) {
      // A previous tab may have closed just after the server commit. Reapplying
      // an already integrated delta emits no update and needs no new revision.
      let changed = false;
      const detect = () => {
        changed = true;
      };
      this.doc.on("update", detect);
      Y.applyUpdate(this.doc, Y.mergeUpdates(outstanding.map((row) => row.bytes)), this);
      this.doc.off("update", detect);
      if (changed) {
        this.queue = outstanding;
        this.current.dirty = true;
        if (!canWrite(info)) this.current.blocked = "conflict";
      } else {
        void forget(outstanding).catch(this.unavailable);
      }
    }
    this.doc.on("update", this.enqueue);
  }

  static fromOpening({ info, userId, rows, storageUnavailable }: Opening) {
    return new DocumentSync(info, userId, rows, storageUnavailable);
  }

  static async open(id: string, userId: string, signal: AbortSignal, visit?: ReturnType<typeof docsVisit>) {
    const data = await readOpening(id, userId, signal, visit);
    signal.throwIfAborted();
    return DocumentSync.fromOpening(data);
  }

  async journaled() {
    await Promise.all(this.pendingWrites);
    return !this.current.storageUnavailable;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.current;
  get editable() {
    return canWrite(this.current.info) && !this.current.blocked && !this.current.superseded;
  }
  get path() {
    return documentPath(this.current.info.id);
  }
  get receipt(): Receipt {
    const { id, revision, generation } = this.current.info;
    return { id, revision, generation };
  }

  private update(partial: Partial<SyncState>) {
    this.current = { ...this.current, ...partial };
    this.listeners.forEach((listener) => listener());
  }

  private unavailable = () => this.update({ storageUnavailable: true });
  private enqueue = (bytes: Uint8Array, origin: unknown) => {
    if (origin === this || this.closed || !this.editable) return;
    const { generation, revision } = this.current.info;
    const entry = { key: crypto.randomUUID(), scope: this.scope, generation, revision, bytes };
    this.queue.push(entry);
    const writing = record(entry).catch(this.unavailable);
    this.pendingWrites.add(writing);
    void writing.finally(() => this.pendingWrites.delete(writing));
    if (!this.current.dirty) this.update({ dirty: true });
    this.schedule(260);
  };

  private schedule(ms: number) {
    if (this.closed || this.timer !== undefined || this.current.blocked || this.current.superseded) return;
    this.timer = window.setTimeout(() => {
      void this.flush().catch(() => {});
    }, ms);
  }

  notify = () => {
    if (this.closed) return;
    this.needsRead = true;
    this.schedule(65);
  };

  async refresh() {
    this.needsRead = true;
    return this.flush();
  }

  flush() {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.current.blocked) return Promise.reject(new Error(this.current.error || "Editing is unavailable."));
    if (!this.running) {
      this.running = this.drain()
        .catch((error: unknown) => {
          let blocked: SyncState["blocked"];
          if (error instanceof ApiError) {
            if ([401, 403, 404].includes(error.status))
              blocked = error.status === 403 && this.current.dirty ? "conflict" : "denied";
            else if (error.status === 409) blocked = "conflict";
            else if (error.status >= 400 && error.status < 500 && ![408, 429].includes(error.status))
              blocked = "invalid";
          }
          this.update({ error: errorMessage(error), blocked });
          this.needsRead = true;
          if (!blocked) this.schedule(Math.min(20_000, 700 * 2 ** Math.min(this.failures++, 5)));
          throw error;
        })
        .finally(() => {
          this.running = undefined;
        });
    }
    return this.running;
  }

  private async drain() {
    while (
      !this.closed &&
      !this.current.blocked &&
      !this.current.superseded &&
      (this.queue.length || this.sending || this.needsRead)
    ) {
      const { revision, generation } = this.current.info;
      this.needsRead = false;
      if (!this.sending && this.queue.length) {
        // Merge rapid typing and IME composition into one POST. Keep retries
        // byte-for-byte identical even if new keystrokes arrive meanwhile.
        const entries = this.queue.splice(0);
        const bytes = entries.length === 1 ? entries[0].bytes : Y.mergeUpdates(entries.map((e) => e.bytes));
        this.sending = {
          operationId: entries.length === 1 ? entries[0].key : crypto.randomUUID(),
          entries,
          update: toBase64(bytes),
        };
      }
      const batch = this.sending;
      const response = batch
        ? await write<Replica>(this.path + "/updates", "POST", {
            operationId: batch.operationId,
            update: batch.update,
            generation,
            since: revision,
          })
        : await request<Replica>(this.path + "?since=" + revision + "&generation=" + generation);
      if (batch) {
        this.sending = undefined;
        void forget(batch.entries).catch(this.unavailable);
      }
      if (this.closed) break;
      if (response.id !== this.current.info.id || response.revision < revision) {
        throw new Error("A stale sync response was ignored.");
      }
      if (response.generation !== generation) {
        if (this.queue.length) {
          this.update({
            blocked: "conflict",
            error: "Another version replaced this document. Save a copy of your draft before reloading.",
          });
        } else {
          this.update({ dirty: false, superseded: true });
        }
        break;
      }
      if (response.snapshot) Y.applyUpdate(this.doc, fromBase64(response.snapshot), this);
      if (response.updates?.length) {
        Y.applyUpdate(this.doc, Y.mergeUpdates(response.updates.map(fromBase64)), this);
      }
      const dirty = this.queue.length > 0;
      this.failures = 0;
      this.update({
        info: envelope(response),
        dirty,
        error: "",
        blocked: dirty && !canWrite(response) ? "conflict" : undefined,
      });
    }
    if (this.current.blocked) throw new Error(this.current.error || "Access changed during editing.");
  }

  async discardPending() {
    await Promise.all(this.pendingWrites);
    const rows = [...(this.sending?.entries ?? []), ...this.queue];
    await forget(rows);
    this.queue = [];
    this.sending = undefined;
    this.update({ dirty: false });
  }

  async clearPreviousDrafts() {
    await forget(this.current.previousDrafts);
    this.update({ previousDrafts: [] });
  }

  close() {
    this.closed = true;
    window.clearTimeout(this.timer);
    this.doc.off("update", this.enqueue);
    this.listeners.clear();
    this.awareness.destroy();
    this.doc.destroy();
  }
}

/** A reconnect after a restore never silently mixes generations. Recreate a
 * detached draft from its own last acknowledged revision for export only. */
export async function recoveredDocuments(sync: DocumentSync) {
  const groups = new Map<number, JournalEntry[]>();
  for (const edit of sync.snapshot().previousDrafts) {
    const entries = groups.get(edit.generation) ?? [];
    entries.push(edit);
    groups.set(edit.generation, entries);
  }
  const drafts = [];
  for (const edits of groups.values()) {
    const revision = edits.reduce((max, row) => Math.max(max, row.revision), 1);
    const data = await request<{ snapshot: string; title: string }>(
      sync.path + "/versions?revision=" + revision + "&snapshot=true",
    );
    const doc = new Y.Doc();
    try {
      Y.applyUpdate(doc, fromBase64(data.snapshot));
      Y.applyUpdate(doc, Y.mergeUpdates(edits.map((e) => e.bytes)));
      drafts.push({ title: data.title, revision, content: yDocToProsemirrorJSON(doc, "default") });
    } finally {
      doc.destroy();
    }
  }
  return drafts;
}
