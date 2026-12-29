import { SheetJournal, type LocalChange } from "./journal";
import { ApiError, request } from "@/lib/api";
import { initialOfficeRead } from "@/lib/initial-office-read";
import { Calculation, type Translation } from "./calculation";
import {
  address,
  addresses,
  blank,
  changedFields,
  empty,
  message,
  point,
  sameCell,
  MAX_CELL_CHARS,
  MAX_CELLS,
  MAX_EDITS,
  type Access,
  type Area,
  type Books,
  type Cell,
  type CellResult,
  type Edit,
  type InitialTab,
  type Metadata,
  type Receipt,
  type Snapshot,
  type Structure,
} from "./model";

// Reuse the same mutation ID and exact body when the response may have been
// lost. Do not invalidate unrelated ATS caches for every cell keystroke.
async function write(path: string, data: object, method = "POST"): Promise<Receipt> {
  const body = JSON.stringify(data);
  if (path === "/api/sheets" && new Blob([body]).size > 20 * 1024 * 1024)
    throw new Error("The imported workbook is too large. Import a smaller selection.");
  const send = () =>
    request<Receipt>(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body,
      invalidate: false,
      timeoutMs: 30_000,
    });
  try {
    return await send();
  } catch (error) {
    if (!navigator.onLine || (error instanceof ApiError && error.status < 500 && error.status !== 408))
      throw error;
    await new Promise((resolve) => window.setTimeout(resolve, 450));
    return send();
  }
}

export function createBook(title: string, tabs?: InitialTab[], mutationId = crypto.randomUUID(), folderId?:string) {
  return write("/api/sheets", { title, tabs, mutationId,folderId });
}
export const spreadsheetRead = initialOfficeRead((id, _actor, signal) =>
  request<Snapshot>("/api/sheets/" + encodeURIComponent(id), { signal, timeoutMs: 30_000 }));
export function restoreBook(id: string, revision: number) {
  return write("/api/sheets/" + id + "/structure", {
    action: "restore",
    expectedRevision: revision,
    mutationId: crypto.randomUUID(),
  });
}
export function listBooks(q: string, scope: string, offset: number, signal: AbortSignal) {
  return request<Books>("/api/sheets?" + new URLSearchParams({ q, scope, offset: String(offset) }), {
    signal,
  });
}

interface Entry {
  tabId: string;
  before: Cell[];
  after: Cell[];
}
interface Pending extends Entry {
  recorded: Promise<boolean>;
  expectedRevision: number;
  mutationId: string;
  cells: Edit[];
  history?: "undo" | "redo";
  resolve: (receipt: Receipt) => void;
  reject: (error: unknown) => void;
}
export interface Review {
  snapshot: Snapshot;
  rows: { local: Cell; latest: Cell; sheet: string }[];
  sameTabs: boolean;
}

function plain(cell: Cell): Required<Edit> {
  return { address: cell.address, input: cell.input, style: cell.style };
}

const key = (c: { tabId: string; address: string }) => c.tabId + ":" + c.address;
const tabLayout = (book?: Metadata) => JSON.stringify(book?.tabs);

/**
 * One visible sparse workbook. Local writes update it immediately and travel
 * through a FIFO with idempotent operation IDs. Never let an older HTTP read
 * erase an in-flight edit. Remote catch-up starts at the last gap-free version.
 */
export class WorkbookStore {
  private listeners = new Set<() => void>();
  private version = 0;
  private controller?: AbortController;
  private active = false;
  private needsRead = false;
  private reading = false;
  private writing = false;
  private calc = new Calculation(() => {
    if (this.active && this.calculating) this.emit();
  });
  get loadingFormulas() {
    return this.calc.loading;
  }
  private calculationId = 0;
  private queue: Pending[] = [];
  private readonly journal?: SheetJournal;
  private interrupted: LocalChange[] = [];
  private inspectJournal = true;
  private retired: string[] = [];
  recoveryError = false;
  private past: Entry[] = [];
  private future: Entry[] = [];
  private outcomes = new Map<string, CellResult>();
  private data = new Map<string, Cell>();
  private loadGeneration = 0;
  meta?: Metadata;
  loading = true;
  savingStructure = false;
  calculating = false;
  error = "";
  calculationError = "";
  blocked?: { message: string; conflict: boolean };

  constructor(
    readonly id: string,
    private readonly actor?: string,
    private readonly fileTicket?: unknown,
  ) {
    if (actor) this.journal = new SheetJournal(actor, id);
  }

  private storageFailure = () => {
    this.recoveryError = true;
    this.emit();
    return false;
  };

  private async forget(keys: string[]) {
    if (keys.length) await this.journal?.forget(keys).catch(this.storageFailure);
  }

  private get path() {
    return "/api/sheets/" + encodeURIComponent(this.id);
  }
  get pending() {
    return this.queue.length + this.interrupted.length;
  }
  get canUndo() {
    return this.past.length > 0 && !this.pending && !this.savingStructure;
  }
  get canRedo() {
    return this.future.length > 0 && !this.pending && !this.savingStructure;
  }
  get editable() {
    return !!this.meta && this.meta.role !== "viewer" && !this.savingStructure && !this.blocked;
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.version;
  private emit() {
    this.version++;
    this.listeners.forEach((listener) => listener());
  }

  start() {
    this.active = true;
    void this.refresh();
    this.calc.warm();
    const online = () => {
      if (this.blocked && !this.blocked.conflict) this.retry();
    };
    window.addEventListener("online", online);
    return () => {
      this.active = false;
      window.removeEventListener("online", online);
      this.controller?.abort();
      this.journal?.stop();
      this.calc.stop();
    };
  }

  get(tabId: string, cell: string) {
    return this.data.get(tabId + ":" + cell) ?? blank(tabId, cell);
  }
  result(tabId: string, addr: string): CellResult {
    const found = this.outcomes.get(tabId + ":" + addr);
    if (found) return found;
    const input = this.get(tabId, addr).input;
    // Preserve the formula in input only. Even a state read after an
    // interrupted download must not report it as the calculated value.
    const display = input.startsWith("=") ? "" : input;
    return { tabId, address: addr, type: input ? "pending" : "blank", display, spill: false };
  }
  *populated(tabId: string) {
    for (const c of this.data.values()) if (c.tabId === tabId) yield c;
  }
  *displayed(tabId: string) {
    for (const c of this.outcomes.values()) if (c.tabId === tabId && c.type !== "blank") yield c;
  }

  private calculate(cells: Cell[], full: boolean) {
    if (!this.meta || !this.active) return;
    if (this.calculationError && !full) {
      // A failed worker can have a partial model. Retry against the whole book.
      cells = [...this.data.values()];
      full = true;
    }
    if (full) this.outcomes.clear();
    else for (const c of cells) this.outcomes.delete(key(c));
    const seq = ++this.calculationId;
    this.calculating = true;
    this.calculationError = "";
    this.calc
      .run<CellResult[]>({ type: "update", tabs: this.meta.tabs, cells, full })
      .then((result) => {
        if (!this.active || seq < this.loadGeneration) return;
        // Worker messages arrive in order. An incremental result may depend
        // on a preceding full snapshot, even when a later edit is in flight.
        for (const cell of result) {
          if (cell.type === "blank" && !cell.spill) this.outcomes.delete(key(cell));
          else this.outcomes.set(key(cell), cell);
        }
      })
      .catch((error) => {
        if (this.active && seq >= this.loadGeneration) {
          this.calculationError = message(error);
          this.outcomes.clear();
        }
      })
      .finally(() => {
        if (this.active && seq === this.calculationId) {
          this.calculating = false;
          this.emit();
        }
      });
  }

  recalculate() {
    this.loadGeneration = this.calculationId + 1;
    this.calc.stop();
    this.calculate([...this.data.values()], true);
    this.emit();
  }

  private stage(cells: Cell[]) {
    for (const cell of cells) {
      if (empty(cell)) this.data.delete(key(cell));
      else this.data.set(key(cell), cell);
    }
  }

  private accept(snapshot: Snapshot) {
    const { cells, full, ...meta } = snapshot;
    const changedTabs = tabLayout(meta) !== tabLayout(this.meta);
    if (full) this.data.clear();
    else if (changedTabs) {
      const ids = new Set(meta.tabs.map((tab) => tab.id));
      for (const [id, cell] of this.data) if (!ids.has(cell.tabId)) this.data.delete(id);
    }
    this.meta = meta;
    this.error = "";
    this.stage(cells);
    if (changedTabs || full) {
      this.past = [];
      this.future = [];
      this.loadGeneration = this.calculationId + 1;
      this.calculate([...this.data.values()], true);
    } else if (cells.length) this.calculate(cells, false);
    this.emit();
  }

  private loseAccess(error: unknown) {
    if (!(error instanceof ApiError) || ![401, 403, 404].includes(error.status)) return false;
    this.meta = undefined;
    this.data.clear();
    this.outcomes.clear();
    this.past = [];
    this.future = [];
    this.queue.splice(0).forEach((op) => op.reject(error));
    this.interrupted = [];
    this.inspectJournal = true;
    this.blocked = undefined;
    this.loadGeneration = this.calculationId + 1;
    this.calc.stop();
    this.error = message(error);
    this.emit();
    return true;
  }

  async refresh() {
    if (!this.active) return;
    if (this.reading || this.pending || this.savingStructure) {
      this.needsRead = true;
      return;
    }
    this.reading = true;
    this.needsRead = false;
    const controller = (this.controller = new AbortController());
    const base = this.meta?.revision;
    try {
      const opening = !base && this.actor ? spreadsheetRead.take(this.fileTicket, this.id, this.actor, controller.signal) : undefined;
      const data = await (opening ?? request<Snapshot>(this.path + (base ? "?since=" + base : ""), {
        signal: controller.signal,
        timeoutMs: 30_000,
      }));
      if (!this.active || controller.signal.aborted) return;
      if (data.id !== this.id) throw new Error("Unexpected spreadsheet response.");
      if (this.pending || this.savingStructure || base !== this.meta?.revision) this.needsRead = true;
      else {
        // Only an authenticated snapshot can unlock recovery on this device.
        if (this.inspectJournal && this.journal) {
          const local = await this.journal.open().catch(() => {
            this.storageFailure();
            return [];
          });
          if (!this.active || controller.signal.aborted) return;
          if (this.pending || this.savingStructure || base !== this.meta?.revision) {
            this.needsRead = true;
            return;
          }
          this.inspectJournal = false;
          if (local.length && data.full && this.alreadySaved(data, local)) {
            // A lost acknowledgement may have left a durable draft for a
            // change that already landed. Never replay its mutation.
            await this.forget(local.map((entry) => entry.key));
            if (!this.active || controller.signal.aborted) return;
          } else if (local.length) {
            this.interrupted = local;
            this.blocked = { message: "Recovered unsaved changes from an earlier session.", conflict: true };
          }
        }
        this.accept(data);
      }
    } catch (error) {
      if (!controller.signal.aborted && !this.loseAccess(error)) this.error = message(error);
    } finally {
      this.reading = false;
      if (this.active) {
        this.loading = false;
        this.emit();
        if (this.needsRead && !this.pending && !this.savingStructure) void this.refresh();
      }
    }
  }

  edit(tabId: string, changes: Edit[], expected?: number, history?: Pending["history"]): Promise<Receipt> {
    const meta = this.meta;
    if (!meta || !this.editable || !meta.tabs.some((tab) => tab.id === tabId))
      throw new Error("This worksheet is not editable.");
    if (changes.length > MAX_EDITS) throw new Error("Change up to 10,000 cells at once.");
    const before: Cell[] = [],
      after: Cell[] = [];
    const seen = new Set<string>();
    let total = this.data.size;
    for (const change of changes) {
      point(change.address);
      if (seen.has(change.address)) throw new Error("The same cell was edited twice.");
      seen.add(change.address);
      const previous = this.get(tabId, change.address);
      const next = { ...previous, ...change };
      if (next.input.length > MAX_CELL_CHARS || next.input.includes("\0"))
        throw new Error("A value is too long or contains a null byte.");
      if (sameCell(previous, next)) continue;
      total += Number(empty(previous)) - Number(empty(next));
      before.push(previous);
      after.push(next);
    }
    if (!after.length) return Promise.resolve({ id: this.id, revision: meta.revision, tabId });
    if (total > MAX_CELLS)
      throw new Error("A workbook can contain up to 100,000 nonempty or formatted cells.");
    const cells = after.map((next, i) => changedFields(before[i], next));
    // Reserve the envelope before staging a change so a local validation
    // failure never blocks the save queue or creates a partial visible paste.
    if (cells.length > 16 && new Blob([JSON.stringify(cells)]).size > 4 * 1024 * 1024 - 256)
      throw new Error("This change exceeds 4 MiB. Use a smaller selection.");
    const mutationId = crypto.randomUUID();
    const recorded = this.journal
      ? this.journal
          .record(mutationId, meta.tabs, tabId, cells)
          .then(() => true)
          .catch(this.storageFailure)
      : Promise.resolve(false);
    const pending = new Promise<Receipt>((resolve, reject) => {
      this.queue.push({
        before,
        after,
        cells,
        tabId,
        expectedRevision: expected ?? meta.revision,
        history,
        recorded,
        mutationId,
        resolve,
        reject,
      });
    });
    this.stage(after);
    this.calculate(after, false);
    this.emit();
    void this.flush();
    return pending;
  }

  private async flush() {
    if (this.writing || this.blocked) return;
    this.writing = true;
    try {
      while (this.queue.length) {
        const current = this.queue[0];
        const { expectedRevision, mutationId, tabId, after, cells } = current;
        await current.recorded;
        if (current !== this.queue[0]) return;
        const receipt = await write(this.path + "/changes", { tabId, expectedRevision, mutationId, cells });
        if (current !== this.queue[0]) return;
        await this.forget([mutationId, ...(this.queue.length === 1 ? this.retired.splice(0) : [])]);
        if (current !== this.queue[0]) return;
        this.queue.shift();
        if (this.meta && receipt.revision === this.meta.revision + 1) {
          // Advance queued edits only over an unbroken chain of our own saves.
          // A gap might include a remote edit, so leave the old check in place.
          for (const op of this.queue) if (op.expectedRevision === this.meta.revision) op.expectedRevision++;
          this.meta = {
            ...this.meta,
            revision: receipt.revision,
            updatedBy: this.actor ?? this.meta.updatedBy,
            updatedAt: Date.now(),
            cellCount: this.data.size,
          };
        } else this.needsRead = true;
        if (current.history === "undo") this.future.push(this.past.pop()!);
        else if (current.history === "redo") this.past.push(this.future.pop()!);
        else {
          this.past.push({ before: current.before, after, tabId });
          this.future = [];
          let size = 0;
          for (let i = this.past.length - 1; i >= 0; i--) {
            size += this.past[i].after.length;
            if (size > 100_000 || this.past.length - i > 80) {
              this.past.splice(0, i + 1);
              break;
            }
          }
        }
        current.resolve(receipt);
        this.emit();
      }
    } catch (error) {
      if (!this.loseAccess(error)) {
        this.blocked = {
          message: message(error),
          conflict: error instanceof ApiError && error.status === 409,
        };
        this.queue.forEach((op) => op.reject(error));
        this.emit();
      }
    } finally {
      this.writing = false;
      if (this.needsRead && !this.pending) void this.refresh();
    }
  }

  retry() {
    if (!this.blocked || this.blocked.conflict) return;
    this.blocked = undefined;
    this.emit();
    void this.flush();
  }

  async review(): Promise<Review> {
    if (!this.blocked || !this.pending) throw new Error("No changes to review.");
    const snapshot = await request<Snapshot>(this.path, { timeoutMs: 30_000 }).catch((error) => {
      this.loseAccess(error);
      throw error;
    });
    return this.compare(
      snapshot,
      this.interrupted.length ? this.interrupted : this.queue,
      this.interrupted[0]?.tabs ?? this.meta?.tabs,
    );
  }

  private alreadySaved(snapshot: Snapshot, edits: LocalChange[]) {
    const { rows, sameTabs } = this.compare(snapshot, edits, edits[0].tabs);
    return sameTabs && rows.every(({ local, latest }) => sameCell(local, latest));
  }

  private compare(
    snapshot: Snapshot,
    edits: Pick<LocalChange, "cells" | "tabId">[],
    originalTabs: Metadata["tabs"] | undefined,
  ): Review {
    const local = new Map<string, Cell>(),
      persisted = new Map(snapshot.cells.map((c) => [key(c), c]));
    for (const op of edits) {
      for (const patch of op.cells) {
        const id = key({ tabId: op.tabId, address: patch.address });
        const base = local.get(id) ?? persisted.get(id) ?? blank(op.tabId, patch.address);
        local.set(id, { ...base, ...patch });
      }
    }
    const rows = Array.from(local.values(), (cell) => ({
      local: cell,
      latest: persisted.get(key(cell)) ?? blank(cell.tabId, cell.address),
      sheet: originalTabs?.find((tab) => tab.id === cell.tabId)?.name ?? "",
    }));
    return { snapshot, rows, sameTabs: tabLayout(snapshot) === JSON.stringify(originalTabs) };
  }

  async resolve(review: Review, keep: boolean) {
    if (!this.blocked || !this.pending) return;
    if (keep && (!review.sameTabs || review.snapshot.role === "viewer"))
      throw new Error("The workbook structure or your access changed.");
    const writes: { tabId: string; cells: Edit[] }[] = [];
    if (keep) {
      // Validate the complete replay first. A remote change may have consumed
      // the remaining capacity since the original edit was made.
      const total = review.rows.reduce(
        (count, { local, latest }) => count + Number(empty(latest)) - Number(empty(local)),
        review.snapshot.cellCount,
      );
      if (total > MAX_CELLS)
        throw new Error("Keeping all edits would exceed 100,000 cells. Copy your changes first.");
      const tabs = new Map<string, Review["rows"]>();
      for (const row of review.rows) {
        const id = row.local.tabId;
        if (!tabs.has(id)) tabs.set(id, []);
        tabs.get(id)!.push(row);
      }
      // Apply clears first across tabs. Split only reviewed replays, never
      // an original paste that the user expects to be atomic.
      for (const clearing of [true, false])
        for (const [tabId, rows] of tabs) {
          let size = 0,
            cells: Edit[] = [];
          for (const { local, latest } of rows) {
            if (empty(local) !== clearing || sameCell(local, latest)) continue;
            const bytes = new Blob([JSON.stringify(changedFields(latest, local))]).size + 1;
            if (cells.length === MAX_EDITS || size + bytes > 4 * 1024 * 1024 - 512) {
              writes.push({ tabId, cells });
              size = 0;
              cells = [];
            }
            cells.push(changedFields(latest, local));
            size += bytes;
          }
          if (cells.length) writes.push({ tabId, cells });
        }
    }
    const oldKeys = [
      ...this.retired,
      ...this.queue.map((op) => op.mutationId),
      ...this.interrupted.map((op) => op.key),
    ];
    if (!writes.length) {
      // Finish deletion before reporting a successful discard. A tab can
      // be closed immediately after the confirmation dialog disappears.
      if (this.interrupted.length) await this.journal?.forget(oldKeys);
      else await this.forget(oldKeys);
    }
    this.retired = [];
    this.queue = [];
    this.interrupted = [];
    this.blocked = undefined;
    this.accept(review.snapshot);
    for (const { tabId, cells } of writes) void this.edit(tabId, cells).catch(() => {});
    // A crash before the replacement is durable must leave the prior draft
    // intact. If local storage is unavailable, wait for server confirmation.
    const replacements = [...this.queue];
    if (replacements.length) {
      const saved = await Promise.all(replacements.map((op) => op.recorded));
      if (saved.every(Boolean) || !this.pending) await this.forget(oldKeys);
      else this.retired.push(...oldKeys);
    }
    this.needsRead = true;
    if (!this.pending) void this.refresh();
  }

  undo(redo = false) {
    const action = (redo ? this.future : this.past).at(-1);
    if (!action || !(redo ? this.canRedo : this.canUndo))
      throw new Error("Wait for the current edit to save.");
    const expected = redo ? action.before : action.after;
    if (expected.some((cell) => !sameCell(this.get(cell.tabId, cell.address), cell))) {
      throw new Error("A collaborator changed these cells. Undo would overwrite their work.");
    }
    return this.edit(
      action.tabId,
      (redo ? action.after : action.before).map(plain),
      undefined,
      redo ? "redo" : "undo",
    );
  }

  async changeBook(data: Structure | Access) {
    if (!this.editable || this.pending || !this.meta)
      throw new Error("Wait for your edits to finish saving.");
    const share = "userId" in data;
    const body = { ...data, expectedRevision: this.meta.revision, mutationId: crypto.randomUUID() };
    this.savingStructure = true;
    this.emit();
    try {
      const receipt = await write(
        this.path + (share ? "/access" : "/structure"),
        body,
        share ? "PUT" : "POST",
      );
      if (!share && data.action === "archive") {
        this.needsRead = false;
        return receipt;
      }
      const dataAfter = await request<Snapshot>(this.path + "?since=" + this.meta.revision);
      if (this.active) this.accept(dataAfter);
      return receipt;
    } catch (error) {
      this.needsRead = true;
      throw error;
    } finally {
      this.savingStructure = false;
      this.emit();
      if (this.needsRead) void this.refresh();
    }
  }

  complete(tabId: string, address: string, input: string, caret: number, preview?: string) {
    return this.calc.run<import("./calculation").FormulaInfo>({
      type: "complete",
      tabId,
      address,
      input,
      caret,
      preview,
    });
  }

  async translate(refs: Translation[]) {
    if (!refs.some((ref) => ref.input.startsWith("="))) return refs.map((ref) => ref.input);
    return this.calc.run<string[]>({ type: "translate", references: refs });
  }

  async fill(tabId: string, area: Area) {
    if (area.height < 2) throw new Error("Select a source row and at least one row beneath it.");
    const revision = this.meta!.revision;
    const targets = addresses(area).slice(area.width);
    const rows = targets.map((cell) => point(cell));
    const source = rows.map((p) => this.get(tabId, address(area.start.row, p.col)));
    const formulas = await this.translate(
      source.map((c, i) => ({ input: c.input, rows: rows[i].row - area.start.row, cols: 0 })),
    );
    return this.edit(
      tabId,
      targets.map((addr, i) => ({ address: addr, input: formulas[i], style: source[i].style })),
      revision,
    );
  }

  async sort(tabId: string, area: Area, ascending: boolean) {
    if (area.height < 2) throw new Error("Select at least two rows to sort.");
    if (this.calculating || this.calculationError)
      throw new Error("Wait for the formulas to finish calculating.");
    const revision = this.meta!.revision;
    const collator = new Intl.Collator("en", { numeric: true, sensitivity: "base" });
    const rows = Array.from({ length: area.height }, (_, i) => area.start.row + i);
    const first = (r: number) => this.result(tabId, address(r, area.start.col));
    rows.sort((a, b) => {
      const x = first(a),
        y = first(b);
      if (!x.display || !y.display) return Number(!!y.display) - Number(!!x.display);
      const n = (item: CellResult) =>
        Number(item.display.replace(/[$,%]/g, "")) / (item.display.endsWith("%") ? 100 : 1);
      const order =
        x.type === "number" && y.type === "number" && Number.isFinite(n(x) - n(y))
          ? n(x) - n(y)
          : collator.compare(x.display, y.display);
      return ascending ? order : -order;
    });
    const target = addresses(area);
    const sources = target.map((addr) => {
      const { row, col } = point(addr);
      const from = rows[row - area.start.row];
      const original = this.get(tabId, address(from, col));
      return { ...original, rows: row - from, cols: 0 };
    });
    const shifted = await this.translate(sources);
    return this.edit(
      tabId,
      target.map((addr, i) => ({ address: addr, input: shifted[i], style: sources[i].style })),
      revision,
    );
  }

  download() {
    if (this.calculating || this.calculationError)
      throw new Error("Calculate the workbook before exporting.");
    return this.calc.run<Uint8Array>({ type: "export" });
  }
}
