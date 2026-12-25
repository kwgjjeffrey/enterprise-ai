import { useLocation } from "react-router-dom";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { DataGrid, type Column, type DataGridHandle, type RenderEditCellContentProps } from "react-data-grid";
import "react-data-grid/lib/styles.css";
import { SemanticControl } from "@/components/semantic-control";
import { matrix, parseDelimited } from "./delimited";
import {
  address,
  addresses,
  belongs,
  columnName,
  MAX_COLUMNS,
  MAX_ROWS,
  point,
  rectangle,
  type Cell,
  type Point,
  type Tab,
} from "./model";
import { bookFields } from "./schema";
import type { WorkbookController } from "./use-workbook";

const ReferenceContext = createContext<import("./formulas").FormulaRange[]>([]);
const GridContext = createContext<WorkbookController | null>(null);
const SourceContext = createContext<Tab | undefined>(undefined);
const rows = Array.from({ length: MAX_ROWS }, (_, i) => i + 1);
const shiftKeys: Record<string, [number, number]> = {
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
};
const clipboardKey = "application/x-ats-sheet-selection";

function ColumnTitle({ col, label }: { col: number; label: string }) {
  const { selected } = useContext(GridContext)!;
  return (
    <span data-active-column={(col >= selected.start.col && col <= selected.end.col) || undefined}>
      {label}
    </span>
  );
}

function CellContent({ row, col }: Point) {
  const { store, tabId: activeTab, selected, cursors } = useContext(GridContext)!;
  const source = useContext(SourceContext);
  const tabId = source?.id ?? activeTab;
  const addr = address(row, col);
  const { style, input } = store.get(tabId, addr);
  const result = store.result(tabId, addr);
  const waiting = result.type === "pending" && input.startsWith("=");
  const hint = waiting ? (store.calculationError ? "Calculation unavailable" : "Calculating…") : undefined;
  const highlighted = !source && belongs(selected, row, col);
  const ref = useContext(ReferenceContext).find(
    ({ first, last }) =>
      row >= Math.min(first.row, last.row) &&
      row <= Math.max(first.row, last.row) &&
      col >= Math.min(first.col, last.col) &&
      col <= Math.max(first.col, last.col),
  );
  const peer = source ? undefined : cursors.find((item) => belongs(item.area, row, col));
  const label = peer && peer.name + " · " + peer.range;
  return (
    <span
      className="sheet-cell"
      data-sheet-cell={addr}
      data-result={result.type}
      data-in-range={highlighted || undefined}
      aria-busy={waiting && store.calculating ? true : undefined}
      title={label ?? hint ?? (result.display || undefined)}
      style={{
        fontWeight: style.bold ? 650 : undefined,
        fontStyle: style.italic ? "italic" : undefined,
        textDecoration:
          [style.underline && "underline", style.strike && "line-through"].filter(Boolean).join(" ") ||
          undefined,
        color: style.color,
        backgroundColor: style.fill,
        textAlign: style.align ?? (result.type === "number" ? "right" : undefined),
      }}
    >
      {waiting ? (store.calculationError ? "—" : "…") : result.display}
      {ref && (
        <span
          className="sheet-formula-ref"
          data-reference={ref.index}
          aria-hidden="true"
          style={{
            color: ["#2862bf", "#b6591d", "#8d46b6", "#0b857a"][ref.index % 4],
            borderTopWidth: row === Math.min(ref.first.row, ref.last.row) ? 2 : 0,
            borderBottomWidth: row === Math.max(ref.first.row, ref.last.row) ? 2 : 0,
            borderLeftWidth: col === Math.min(ref.first.col, ref.last.col) ? 2 : 0,
            borderRightWidth: col === Math.max(ref.first.col, ref.last.col) ? 2 : 0,
          }}
        />
      )}
      {peer && (
        <span
          aria-label={label}
          role="img"
          className="sheet-peer-range"
          style={{
            color: peer.color,
            borderTopWidth: row === peer.area.start.row ? 2 : 0,
            borderBottomWidth: row === peer.area.end.row ? 2 : 0,
            borderLeftWidth: col === peer.area.start.col ? 2 : 0,
            borderRightWidth: col === peer.area.end.col ? 2 : 0,
          }}
        />
      )}
    </span>
  );
}

function CellEditor({ rowIdx, column, onRowChange, onClose }: RenderEditCellContentProps<number>) {
  const { form, values, draft, cellEditor } = useContext(GridContext)!;
  useLayoutEffect(() => {
    cellEditor.current = onClose;
    return () => {
      cellEditor.current = null;
    };
  }, [cellEditor, onClose]);
  const changed = useRef(false);
  useLayoutEffect(() => {
    // Programmatic edits (function insertion and picking a range) use the
    // same dirty marker as keystrokes so F2 and double-click commit once.
    if (draft && !changed.current) {
      changed.current = true;
      onRowChange(-(rowIdx + 1));
    }
  }, [draft, onRowChange, rowIdx]);
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const input = container.current?.querySelector("input");
    input?.focus({ preventScroll: true });
    input?.select();
  }, []);
  return (
    <div ref={container} className="sheet-cell-edit">
      <SemanticControl
        id={"edit-" + address(rowIdx + 1, column.idx)}
        autoFocus
        field={bookFields.input}
        value={values.input}
        change={(input) => form.change({ input })}
      />
    </div>
  );
}

function columnSet(frozen: boolean, editable: boolean, narrow: boolean): Column<number>[] {
  const gutter = narrow ? 45 : 55;
  return [
    {
      key: "row",
      name: "",
      width: gutter,
      minWidth: gutter,
      maxWidth: gutter,
      frozen: true,
      cellClass: "sheet-row-id",
      renderCell: ({ row }) => row,
    },
    ...Array.from({ length: MAX_COLUMNS }, (_, n): Column<number> => {
      const col = n + 1,
        label = columnName(col);
      return {
        key: label,
        name: label,
        width: narrow ? 108 : 132,
        minWidth: 56,
        maxWidth: 640,
        resizable: true,
        frozen: col === 1 && frozen,
        editable,
        renderHeaderCell: () => <ColumnTitle col={col} label={label} />,
        renderCell: ({ row }) => <CellContent row={row} col={col} />,
        renderEditCell: (props) => <CellEditor {...props} />,
      };
    }),
  ];
}

type Copied = { token: string; values: Cell[]; start: Point };
const bounded = (n: number, max: number) => Math.max(1, Math.min(max, n));
const inputTarget = (target: EventTarget) =>
  target instanceof HTMLElement && !!target.closest("input,textarea");

export function Grid({
  controller,
  grid,
  frozen,
  refs,
  source,
}: {
  source?: Tab;
  refs: import("./formulas").FormulaRange[];
  controller: WorkbookController;
  grid: RefObject<DataGridHandle | null>;
  frozen: boolean;
}) {
  const { store, tabId, selected, addr, select, invoke, perform, commit, copy, cancel, report } = controller;
  const container = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(() => window.innerWidth <= 480);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setNarrow(entry.contentRect.width <= 480));
    observer.observe(container.current!);
    return () => observer.disconnect();
  }, []);
  const columns = useMemo(
    () => columnSet(frozen, store.editable && !source, narrow),
    [frozen, store.editable, narrow, source],
  );
  const copied = useRef<Copied | null>(null);
  const programmatic = useRef(false);
  const anchor = useRef<Point>(selected.start);
  const cursor = useRef<Point>(selected.end);
  const dragging = useRef(false);
  const expanded = useRef(false);
  const position = useRef<Point | null>(null);
  const active = useRef(tabId);
  const focusNew = useRef(useLocation().state?.created === true);

  useLayoutEffect(() => {
    const next = selected.start;
    if (dragging.current || expanded.current) {
      expanded.current = false;
      return;
    }
    anchor.current = next;
    cursor.current = selected.end;
    if (active.current === tabId && position.current?.row === next.row && position.current.col === next.col)
      return;
    active.current = tabId;
    position.current = next;
    programmatic.current = true;
    grid.current?.setActivePosition(
      { rowIdx: next.row - 1, idx: next.col },
      { shouldFocus: focusNew.current },
    );
    focusNew.current = false;
    grid.current?.scrollToCell({ rowIdx: next.row - 1, idx: next.col });
    programmatic.current = false;
  }, [addr, tabId, grid, controller.values.range]);

  useEffect(() => {
    const release = () => {
      dragging.current = false;
    };
    window.addEventListener("mouseup", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("mouseup", release);
      window.removeEventListener("blur", release);
    };
  }, []);

  const expand = (next: Point) => {
    if (cursor.current.row === next.row && cursor.current.col === next.col) return;
    try {
      const area = rectangle(anchor.current, next);
      cursor.current = next;
      expanded.current = true;
      select(area);
      grid.current?.scrollToCell({ rowIdx: next.row - 1, idx: next.col });
    } catch (error) {
      report(error);
    }
  };
  function go(row: number, col: number) {
    grid.current?.setActivePosition(
      { rowIdx: bounded(row, MAX_ROWS) - 1, idx: bounded(col, MAX_COLUMNS) },
      { shouldFocus: true },
    );
  }
  async function paste(cells: Copied | null, text: string) {
    const revision = store.meta!.revision;
    if (!cells) {
      const matrixRows = parseDelimited(text, "\t");
      const changes = matrix(matrixRows, selected.start);
      if (changes.length === 1 && selected.size > 1)
        return store.edit(
          tabId,
          addresses(selected).map((address) => ({ address, input: changes[0].input })),
          revision,
        );
      const width = Math.max(...matrixRows.map((row) => row.length));
      if (width * matrixRows.length <= 10_000)
        select(
          rectangle(selected.start, {
            row: selected.start.row + matrixRows.length - 1,
            col: selected.start.col + width - 1,
          }),
        );
      return store.edit(tabId, changes, revision);
    }
    const deltaRows = selected.start.row - cells.start.row,
      deltaCols = selected.start.col - cells.start.col;
    const targets = cells.values.map((c) => {
      const loc = point(c.address);
      if (loc.col + deltaCols > MAX_COLUMNS || loc.row + deltaRows > MAX_ROWS)
        throw new Error("Pasted cells extend outside the worksheet.");
      return address(loc.row + deltaRows, loc.col + deltaCols);
    });
    const inputs = await store.translate(
      cells.values.map((c) => ({ input: c.input, rows: deltaRows, cols: deltaCols })),
    );
    return store.edit(
      tabId,
      targets.map((address, i) => ({ address, input: inputs[i], style: cells.values[i].style })),
      revision,
    );
  }

  return (
    <SourceContext.Provider value={source}>
      <ReferenceContext.Provider value={refs}>
        <GridContext.Provider value={controller}>
          <div
            ref={container}
            className="sheet-grid"
            data-reference-source={source ? true : undefined}
            onMouseOver={(event) => {
              if (!dragging.current || !(event.buttons & 1)) return;
              const target = (event.target as HTMLElement).closest<HTMLElement>("[data-sheet-cell]")?.dataset
                .sheetCell;
              if (target) expand(point(target));
            }}
          >
            <DataGrid
              className="rdg-light"
              aria-label={"Cells in " + (source ?? controller.tab)?.name}
              ref={grid}
              rows={rows}
              columns={columns}
              rowHeight={28}
              headerRowHeight={28}
              onRowsChange={() => commit()}
              onCellMouseDown={({ column, row }, event) => {
                if (!column.idx) {
                  event.preventGridDefault();
                  return;
                }
                if (event.shiftKey) {
                  event.preventGridDefault();
                  event.preventDefault();
                  expand({ row, col: column.idx });
                  return;
                }
                const next = { row, col: column.idx };
                dragging.current = true;
                anchor.current = next;
                cursor.current = next;
                if (position.current?.row === row && position.current.col === column.idx && selected.size > 1)
                  select(rectangle(next));
              }}
              onActivePositionChange={({ rowIdx, column }) => {
                if (programmatic.current || rowIdx < 0 || !column?.idx) return;
                const next = { row: rowIdx + 1, col: column.idx };
                position.current = next;
                anchor.current = next;
                cursor.current = next;
                select(rectangle(next));
              }}
              onCellCopy={(_, event) => {
                if (inputTarget(event.target)) return;
                event.preventDefault();
                if (store.calculating || store.calculationError) {
                  report(new Error("Calculate the workbook before copying cells."));
                  return;
                }
                const token = crypto.randomUUID();
                copied.current = {
                  token,
                  start: selected.start,
                  values: addresses(selected).map((addr) => store.get(tabId, addr)),
                };
                event.clipboardData.setData("text/plain", copy());
                event.clipboardData.setData(clipboardKey, token);
              }}
              onCellPaste={({ row }, event) => {
                if (inputTarget(event.target)) return row;
                event.preventDefault();
                const token = event.clipboardData.getData(clipboardKey);
                const data = token && copied.current?.token === token ? copied.current : null;
                const text = event.clipboardData.getData("text/plain");
                if (text || data) perform(() => paste(data, text));
                return row;
              }}
              onCellKeyDown={(args, event) => {
                if (event.nativeEvent.isComposing) {
                  event.preventGridDefault();
                  return;
                }
                const stop = () => {
                  event.preventDefault();
                  event.preventGridDefault();
                };
                const col = args.column?.idx || 1,
                  row = args.rowIdx + 1;
                if (args.mode === "EDIT") {
                  if (event.key === "Escape") cancel();
                  else if (event.key === "Enter") {
                    stop();
                    args.onClose(true);
                    requestAnimationFrame(() => go(row + (event.shiftKey ? -1 : 1), col));
                  }
                  return;
                }
                if (row <= 0 || !args.column?.idx) return;
                const modifier = event.ctrlKey || event.metaKey,
                  k = event.key.toLowerCase();
                if ((modifier && k === "c") || (modifier && k === "v")) return;
                if (modifier && (k === "z" || k === "y")) {
                  stop();
                  if (store.editable) perform(() => store.undo(event.shiftKey || k === "y"));
                  return;
                }
                if (modifier && ["b", "i", "u", "d"].includes(k)) {
                  stop();
                  if (!store.editable) return;
                  if (k === "d") invoke("fill");
                  else invoke("style", { format: k === "b" ? "bold" : k === "i" ? "italic" : "underline" });
                  return;
                }
                if (event.key === "Delete" || event.key === "Backspace") {
                  stop();
                  if (store.editable) invoke("clear");
                  return;
                }
                if (event.shiftKey && Object.hasOwn(shiftKeys, event.key)) {
                  stop();
                  const [r, c] = shiftKeys[event.key];
                  expand({
                    row: bounded(cursor.current.row + r, MAX_ROWS),
                    col: bounded(cursor.current.col + c, MAX_COLUMNS),
                  });
                  return;
                }
                if (event.key === "Escape") {
                  stop();
                  select(rectangle(anchor.current));
                  return;
                }
                if (event.key === "Home") {
                  stop();
                  go(modifier ? 1 : row, 1);
                  return;
                }
                if ((event.key === "ArrowUp" && row === 1) || (event.key === "ArrowLeft" && col === 1))
                  stop();
              }}
            />
          </div>
        </GridContext.Provider>
      </ReferenceContext.Provider>
    </SourceContext.Provider>
  );
}
