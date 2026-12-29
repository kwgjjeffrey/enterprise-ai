import { getTokens } from "@ironcalc/wasm-xlsx";
import { address, type Cell, type Tab } from "./model";

// IronCalc infers a formula's number format when setUserInput runs, even
// while evaluation is paused. Loading the same cells in a different order
// must not change what a collaborator sees. Numeric calculation and cycles
// are still handled entirely by IronCalc.
export class FormatSources {
  private tabs = new Map<string, string>();
  private sources = new Map<string, Set<string>>();
  private readers = new Map<string, Set<string>>();

  reset(tabs: Tab[]) {
    this.tabs = new Map(tabs.map(({ id, name }) => [name.toLowerCase(), id]));
    this.sources.clear();
    this.readers.clear();
  }

  update(id: string, cell: Cell) {
    for (const source of this.sources.get(id) ?? []) {
      const readers = this.readers.get(source)!;
      readers.delete(id);
      if (!readers.size) this.readers.delete(source);
    }
    this.sources.delete(id);
    if (cell.style.format || !cell.input.startsWith("=")) return;
    const sources = new Set<string>();
    for (const { token } of getTokens(cell.input)) {
      if (!token || typeof token !== "object") continue;
      // Ranges inherit units from the top-left cell. Never enumerate the
      // contents of an entire column or a million-cell rectangle.
      const ref = "Reference" in token ? token.Reference : "Range" in token ? token.Range : null;
      if (!ref) continue;
      const tab = ref.sheet ? this.tabs.get(ref.sheet.toLowerCase()) : cell.tabId;
      if (!tab) continue;
      const row = "left" in ref ? Math.min(ref.left.row, ref.right.row) : ref.row;
      const col = "left" in ref ? Math.min(ref.left.column, ref.right.column) : ref.column;
      sources.add(tab + ":" + address(row, col));
    }
    if (!sources.size) return;
    this.sources.set(id, sources);
    for (const source of sources) {
      let readers = this.readers.get(source);
      if (!readers) this.readers.set(source, (readers = new Set()));
      readers.add(id);
    }
  }

  // Only re-enter an existing formula if a source may have changed units.
  // For plain integer edits and fixed number formats the normal dependency
  // evaluation suffices. A Set also bounds traversal of circular references.
  affected(ids: Set<string>, writes: Map<string, Cell>, cells: Map<string, Cell>) {
    for (const id of ids) {
      for (const reader of this.readers.get(id) ?? []) {
        ids.add(reader);
        writes.set(reader, cells.get(reader)!);
      }
    }
  }

  ordered(writes: Map<string, Cell>): Iterable<Cell> {
    if (!this.sources.size || writes.size < 2) return writes.values();
    const ready: string[] = [];
    const pending = new Map<string, number>();
    for (const id of writes.keys()) {
      let count = 0;
      for (const source of this.sources.get(id) ?? []) if (writes.has(source)) count++;
      if (count) pending.set(id, count);
      else ready.push(id);
    }
    if (!pending.size) return writes.values();
    // Iterative topological order also handles long chains without recursion.
    for (const id of ready) {
      for (const dependent of this.readers.get(id) ?? []) {
        const count = pending.get(dependent);
        if (count === undefined) continue;
        if (count > 1) pending.set(dependent, count - 1);
        else {
          pending.delete(dependent);
          ready.push(dependent);
        }
      }
    }
    for (const id of Array.from(pending.keys()).sort()) ready.push(id);
    return ready.map((id) => writes.get(id)!);
  }
}

export function changesFormat(previous: Cell | undefined, cell: Cell) {
  if (previous?.style.format !== cell.style.format) return true;
  if (cell.style.format || previous?.input === cell.input) return false;
  return !/^-?\d+$/.test(previous?.input ?? "") || !/^-?\d+$/.test(cell.input);
}
