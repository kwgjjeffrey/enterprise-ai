import { Model, getTokens } from "@ironcalc/wasm-xlsx";
import { changesFormat, FormatSources } from "./formats";
import {
  address,
  columnName,
  empty,
  MAX_CELLS,
  MAX_COLUMNS,
  MAX_ROWS,
  MAX_TABS,
  point,
  type Cell,
  type CellResult,
  type Edit,
  type InitialTab,
  type Style,
  type Tab,
} from "./model";

const previewFunctions = new Set(
  "SUM SUMIF SUMIFS AVERAGE AVERAGEIF AVERAGEIFS COUNT COUNTA COUNTIF COUNTIFS COUNTBLANK MIN MAX MEDIAN IF IFS IFERROR AND OR NOT ABS SQRT POWER ROUND ROUNDUP ROUNDDOWN MOD INT VLOOKUP XLOOKUP MATCH INDEX LEN LOWER UPPER LEFT RIGHT TRIM CONCATENATE TRUE FALSE".split(
    " ",
  ),
);

const formats = {
  number: "#,##0.00",
  integer: "#,##0",
  decimal: "0.00",
  currency: '"$"#,##0.00',
  percent: "0.00%",
  date: "yyyy-mm-dd",
};

const key = (cell: { tabId: string; address: string }) => cell.tabId + ":" + cell.address;

function newModel(tabs: Tab[]) {
  const model = new Model("Workbook", "en", "UTC", "en");
  for (let i = 1; i < tabs.length; i++) model.newSheet();
  // Avoid collisions when an existing workbook's tabs are named out of order.
  const taken = new Set(tabs.map((tab) => tab.name.toLowerCase()));
  tabs.forEach((_, i) => {
    let name = "tmp_" + i;
    while (taken.has(name)) name += "_";
    model.renameSheet(i, name);
  });
  tabs.forEach((tab, i) => model.renameSheet(i, tab.name));
  return model;
}

function write(model: Model, sheet: number, cell: Cell, replace: boolean) {
  const { row, col: column } = point(cell.address);
  if (replace) model.rangeClearAll(sheet, row, column, row, column);
  if (cell.input) model.setUserInput(sheet, row, column, cell.input);
  if (cell.style.format)
    model.updateRangeStyle(
      { sheet, row, column, width: 1, height: 1 },
      "num_fmt",
      formats[cell.style.format],
    );
}

function display(
  model: Model,
  sheet: number,
  tabId: string,
  row: number,
  col: number,
  spill = false,
): CellResult {
  const value = model.getFormattedCellValue(sheet, row, col);
  const kind = model.getCellType(sheet, row, col);
  return {
    tabId,
    address: address(row, col),
    display: value,
    spill,
    type:
      kind === 16
        ? "error"
        : kind === 4
          ? "logical"
          : kind === 2
            ? "text"
            : value === ""
              ? "blank"
              : "number",
  };
}

// All parsing and calculation happens off the UI thread. Keep one model per
// open workbook, apply only edits, and return changed cells and formula results.
export class Calculator {
  private model?: Model;
  private cells = new Map<string, Cell>();
  private formulas = new Map<string, Cell>();
  private previous = new Map<string, CellResult>();
  private spills = new Map<string, CellResult>();
  private tabIndexes = new Map<string, number>();
  private formatSources = new FormatSources();
  private mutations = 0;

  // Only dry-run bounded, scalar drafts. Never write an unfinished formula
  // to the active model or run speculative full-book calculations at scale.
  private previewBytes?: Uint8Array;
  private preview(index: number, target: Cell, input: string) {
    if (!this.model || this.cells.size > 2000 || this.formulas.size > 250 || input.length > 500) return;
    for (const { token } of getTokens(input)) {
      if (typeof token === "object") {
        if ("Ident" in token && !previewFunctions.has(token.Ident.toUpperCase())) return;
        if ("Range" in token) {
          const { left, right } = token.Range;
          if ((Math.abs(left.row - right.row) + 1) * (Math.abs(left.column - right.column) + 1) > 10000)
            return;
        }
      } else if (token === "Colon" || token === "LeftBrace" || token === "LeftBracket" || token === "Spill")
        return;
    }
    this.previewBytes ??= this.model.toBytes();
    if (this.previewBytes.length > 524288) return;
    const scratch = Model.fromBytes(this.previewBytes, "en");
    try {
      const cell = point(target.address);
      write(scratch, index, { ...target, input }, true);
      return {
        display: scratch.getFormattedCellValue(index, cell.row, cell.col).slice(0, 180),
        error: scratch.getCellType(index, cell.row, cell.col) === 16,
      };
    } finally {
      scratch.free();
    }
  }
  complete(tabId: string, address: string, input: string, caret: number, preview?: string) {
    const index = this.tabIndexes.get(tabId);
    if (index === undefined || !this.model) throw new Error("The worksheet is still loading.");
    const cell = point(address);
    const result = this.model.getFormulaCompletion(
      index,
      cell.row,
      cell.col,
      input,
      Array.from(input.slice(0, caret)).length,
    );
    const target = this.cells.get(key({ tabId, address })) ?? { tabId, address, input: "", style: {} };
    return { ...result, preview: preview ? this.preview(index, target, preview) : undefined };
  }
  update(tabs: Tab[], edits: Cell[], full: boolean) {
    this.previewBytes = undefined;
    if (full) {
      this.cells.clear();
      this.formulas.clear();
      this.previous.clear();
      this.spills.clear();
      this.tabIndexes = new Map(tabs.map((tab, i) => [tab.id, i]));
      this.formatSources.reset(tabs);
    }
    // The engine owns undo records internally. A bounded periodic rebuild
    // releases old records; user-visible undo is version checked separately.
    const replace = full || !this.model || this.mutations > 5_000;
    if (replace) {
      this.model?.free();
      this.model = newModel(tabs);
      this.mutations = 0;
    }
    const model = this.model!;
    model.pauseEvaluation();
    const dirty = new Map<string, Cell>();
    const units = new Set<string>();
    for (const cell of edits) {
      const id = key(cell);
      const previous = this.cells.get(id);
      if (!replace && changesFormat(previous, cell)) units.add(id);
      if (cell.input.startsWith("=") || previous?.input.startsWith("=")) this.formatSources.update(id, cell);
      if (empty(cell)) this.cells.delete(id);
      else this.cells.set(id, cell);
      if (cell.input.startsWith("=")) this.formulas.set(id, cell);
      else this.formulas.delete(id);
      dirty.set(id, cell);
    }
    const writes = replace ? this.cells : new Map(dirty);
    if (!replace && units.size) this.formatSources.affected(units, writes, this.cells);
    for (const item of this.formatSources.ordered(writes)) {
      write(model, this.tabIndexes.get(item.tabId)!, item, !replace);
    }
    if (!replace) this.mutations += writes.size;
    model.resumeEvaluation();
    model.evaluate();
    model.flushSendQueue();

    const result = new Map<string, CellResult>();
    // A model can have tens of thousands of unrelated formulas. Only send a
    // dependent formula across the worker boundary when its result changed.
    // Explicit edits always need a result because the UI invalidated those.
    const changed = new Set(dirty.keys());
    for (const [id, child] of this.spills) {
      result.set(id, { ...child, display: "", type: "blank", spill: false });
      const original = this.cells.get(id);
      if (original) dirty.set(id, original);
    }
    this.spills.clear();
    for (const [id, formula] of this.formulas) dirty.set(id, formula);
    for (const [id, cell] of dirty) {
      const { row, col } = point(cell.address);
      const sheet = this.tabIndexes.get(cell.tabId)!;
      result.set(id, display(model, sheet, cell.tabId, row, col));
      if (!cell.input.startsWith("=")) continue;
      const structure = model.getCellArrayStructure(sheet, row, col);
      if (typeof structure !== "object" || !("DynamicAnchor" in structure)) continue;
      const [width, height] = structure.DynamicAnchor;
      if (
        width * height + this.spills.size > MAX_CELLS ||
        row + height - 1 > MAX_ROWS ||
        col + width - 1 > MAX_COLUMNS
      ) {
        throw new Error("The formula result exceeds the worksheet limits.");
      }
      for (let i = 0; i < height; i++)
        for (let j = 0; j < width; j++) {
          if (!i && !j) continue;
          const child = display(model, sheet, cell.tabId, row + i, col + j, true);
          this.spills.set(key(child), child);
        }
    }
    for (const [id, child] of this.spills) result.set(id, child);
    const updates: CellResult[] = [];
    for (const [id, value] of result) {
      const old = this.previous.get(id);
      if (
        !old ||
        changed.has(id) ||
        value.display !== old.display ||
        value.type !== old.type ||
        value.spill !== old.spill
      ) {
        updates.push(value);
      }
      if (this.formulas.has(id) || value.spill) this.previous.set(id, value);
      else this.previous.delete(id);
    }
    return updates;
  }

  export() {
    if (!this.model) throw new Error("Wait for the workbook to finish loading.");
    // Copy so export-only font/fill operations don't grow the live undo queue.
    const copy = Model.fromBytes(this.model.toBytes(), "en");
    try {
      copy.pauseEvaluation();
      for (const cell of this.cells.values()) {
        const { row, col: column } = point(cell.address);
        const sheet = this.tabIndexes.get(cell.tabId)!;
        const range = { sheet, row, column, width: 1, height: 1 };
        const s = cell.style;
        for (const [path, val] of [
          ["font.b", s.bold],
          ["font.i", s.italic],
          ["font.u", s.underline],
          ["font.strike", s.strike],
          ["font.color", s.color],
          ["fill.color", s.fill],
          ["alignment.horizontal", s.align],
        ] as const)
          if (val) copy.updateRangeStyle(range, path, String(val));
      }
      copy.resumeEvaluation();
      copy.evaluate();
      return copy.toXlsx();
    } finally {
      copy.free();
    }
  }
}

function importStyle(model: Model, sheet: number, row: number, col: number) {
  const source = model.getCellStyle(sheet, row, col).style;
  const style: Style = {};
  if (source.font.b) style.bold = true;
  if (source.font.i) style.italic = true;
  if (source.font.u) style.underline = true;
  if (source.font.strike) style.strike = true;
  const color = source.font.color && model.resolveColor(source.font.color);
  const fill = source.fill.color && model.resolveColor(source.fill.color);
  if (color && /^#[a-f0-9]{6}$/i.test(color)) style.color = color;
  if (fill && /^#[a-f0-9]{6}$/i.test(fill)) style.fill = fill;
  const align = source.alignment?.horizontal;
  if (align === "left" || align === "center" || align === "right") style.align = align;
  const fmt = source.num_fmt.toLowerCase();
  if (fmt.includes("%")) style.format = "percent";
  else if (fmt.includes("$")) style.format = "currency";
  else if (fmt.includes("yy") && fmt.includes("d")) style.format = "date";
  else if (fmt === formats.number) style.format = "number";
  else if (fmt === formats.integer) style.format = "integer";
  else if (fmt === formats.decimal) style.format = "decimal";
  return style;
}

export function readXlsx(bytes: Uint8Array): InitialTab[] {
  if (bytes.byteLength > 8 * 1024 * 1024) throw new Error("Import an XLSX file up to 8 MiB.");
  const file = Model.fromXlsx(bytes, "Workbook", "en", "UTC", "en");
  try {
    const sheets = file.getWorksheetsProperties();
    if (!sheets.length || sheets.length > MAX_TABS) throw new Error("Import between 1 and 32 worksheets.");
    let count = 0;
    return sheets.map((tab, sheet) => {
      if (tab.state !== "visible") throw new Error("Unhide all worksheets before importing.");
      const cells: Edit[] = [];
      // The engine exposes sparse row lists per Excel column, not an unsafe
      // user-declared used range. Check out-of-bounds columns instead of truncating.
      for (let col = 1; col <= 16_384; col++) {
        const rows = file.getRowsWithData(sheet, col);
        if (!rows.length) continue;
        if (col > MAX_COLUMNS) throw new Error("A worksheet has data beyond column AMJ.");
        for (const row of rows) {
          if (row > MAX_ROWS) throw new Error("A worksheet has data beyond row 100,000.");
          const structure = file.getCellArrayStructure(sheet, row, col);
          if (typeof structure === "object" && "DynamicChild" in structure) continue;
          const input = file.getCellContent(sheet, row, col);
          const style = importStyle(file, sheet, row, col);
          if (!input && !Object.keys(style).length) continue;
          if (++count > MAX_CELLS) throw new Error("Import at most 100,000 nonempty or formatted cells.");
          cells.push({ address: address(row, col), input, style });
        }
      }
      return { name: tab.name, cells };
    });
  } finally {
    file.free();
  }
}

// Translate only references identified by the engine's lexer. Strings, function
// names, absolute coordinates and quoted sheet names survive copy and fill.
export function shifted(input: string, rows: number, cols: number) {
  if (!input.startsWith("=") || (!rows && !cols)) return input;
  const chars = Array.from(input);
  for (const marked of getTokens(input).reverse()) {
    if (typeof marked.token !== "object" || !("Reference" in marked.token || "Range" in marked.token))
      continue;
    const token = chars.slice(marked.start, marked.end).join("");
    const cut = token.lastIndexOf("!") + 1;
    const references = token
      .slice(cut)
      .replace(/(\$?)([a-z]+)|(\$?)(\d+)/gi, (text, fixedColumn, letters, fixedRow, digits) => {
        if (fixedColumn || fixedRow) return text;
        if (letters) {
          let col = 0;
          for (const ch of letters.toUpperCase()) col = col * 26 + ch.charCodeAt(0) - 64;
          col += cols;
          return col < 1 || col > 16_384 ? "#REF!" : columnName(col);
        }
        const row = Number(digits) + rows;
        return row < 1 || row > 1_048_576 ? "#REF!" : String(row);
      });
    chars.splice(
      marked.start,
      marked.end - marked.start,
      references.includes("#REF!") ? "#REF!" : token.slice(0, cut) + references,
    );
  }
  return chars.join("");
}
