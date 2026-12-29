import { pendingJournal } from "@/lib/office-journal";
import type { Edit, Metadata } from "./model";

// Store only fields the user actually edited. In particular, a format-only
// change must never restore an older formula over somebody else's edit.
export interface LocalChange {
  scope: string;
  key: string;
  writer: string;
  sequence: number;
  time: number;
  tabs: Metadata["tabs"];
  tabId: string;
  cells: Edit[];
}

const storage = pendingJournal<LocalChange>("enterprise-sheets");
const lockName = (id: string) => "enterprise-sheets/" + id;

// Each open tab owns one writer. Web Locks are automatically released on a
// crash. A tab may only offer a previous writer's changes after obtaining its
// lock. Browsers without locks still require explicit per-batch review.
export class SheetJournal {
  private writer = crypto.randomUUID();
  private next = 0;
  private leases = new Map<string, () => void>();
  private generation = 0;
  readonly scope: string;
  constructor(actor: string, workbook: string) {
    this.scope = JSON.stringify([actor, workbook]);
  }

  private claim(writer: string) {
    if (!navigator.locks || this.leases.has(writer)) return Promise.resolve(true);
    const generation = this.generation;
    return new Promise<boolean>((resolve, reject) => {
      navigator.locks
        .request(lockName(writer), { ifAvailable: true }, async (lock) => {
          if (!lock || generation !== this.generation) {
            resolve(false);
            return;
          }
          const held = new Promise<void>((release) => this.leases.set(writer, release));
          resolve(true);
          await held;
        })
        .catch(reject);
    });
  }

  stop() {
    this.generation++;
    this.leases.forEach((release) => release());
    this.leases.clear();
  }

  async open() {
    const generation = this.generation;
    if (!(await this.claim(this.writer))) return [];
    const rows = await storage.recover(this.scope);
    // Offer one interrupted editing session at a time. A later load handles
    // the rest rather than silently merging two competing drafts.
    const writers = [...new Set(rows.sort((a, b) => b.time - a.time).map((row) => row.writer))];
    for (const writer of writers) {
      if (generation !== this.generation) return [];
      if (writer === this.writer || !(await this.claim(writer))) continue;
      // The original tab may have completed its requests between the first
      // read and lock acquisition. Re-read once we own the abandoned journal.
      const current = (await storage.recover(this.scope)).filter((row) => row.writer === writer);
      if (current.length) return current.sort((a, b) => a.sequence - b.sequence);
    }
    return [];
  }

  record(key: string, tabs: Metadata["tabs"], tabId: string, cells: Edit[]) {
    return storage.record({
      key,
      scope: this.scope,
      writer: this.writer,
      sequence: ++this.next,
      time: Date.now(),
      tabs,
      tabId,
      cells,
    });
  }
  forget(keys: string[]) {
    return storage.forget(keys.map((key) => ({ key })));
  }
}
