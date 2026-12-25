import { useEffect, useRef, useState, type RefObject } from "react";
import type { FormulaEditor } from "./FormulaEditor";
import type { DataGridHandle } from "react-data-grid";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDownAZ,
  ArrowDownToLine,
  ArrowDownZA,
  Bold,
  Check,
  ChevronDown,
  ClipboardPaste,
  DollarSign,
  Eraser,
  Italic,
  PaintBucket,
  Percent,
  Redo2,
  Search,
  Sigma,
  Snowflake,
  Strikethrough,
  Underline,
  Undo2,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { SemanticControl } from "@/components/semantic-control";
import { address, area, MAX_ROWS, point, rectangle, type Point } from "./model";
import { bookFields } from "./schema";
import type { WorkbookController } from "./use-workbook";

const effects: [string, string, LucideIcon][] = [
  ["bold", "Bold", Bold],
  ["italic", "Italic", Italic],
  ["underline", "Underline", Underline],
  ["strike", "Strikethrough", Strikethrough],
];
const alignments: [string, string, LucideIcon][] = [
  ["left", "Align left", AlignLeft],
  ["center", "Center", AlignCenter],
  ["right", "Align right", AlignRight],
];
const numbers = {
  general: "Automatic",
  number: "Number",
  integer: "Integer",
  decimal: "Two decimals",
  currency: "Currency",
  percent: "Percent",
  date: "Date",
};
const colors = [
  ["Forest", "#22593E"],
  ["Mint", "#D6F4E4"],
  ["Blue", "#DBE9FF"],
  ["Gold", "#FFF0B8"],
  ["Coral", "#FFDACE"],
  ["Lavender", "#E8DDFF"],
  ["Gray", "#E8ECEE"],
  ["White", "#FFFFFF"],
];
const inks = [
  ["Black", "#1C2720"],
  ["Green", "#187349"],
  ["Blue", "#225AC2"],
  ["Red", "#A42323"],
  ["White", "#FFFFFF"],
];

function Tool({
  label,
  icon: Icon,
  onClick,
  disabled,
  active,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  disabled?: boolean;
  active?: boolean;
}) {
  return (
    <Button
      size="icon-sm"
      variant="ghost"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon />
    </Button>
  );
}

export function Toolbar({
  controller,
  frozen,
  toggleFrozen,
  paste,
  find,
}: {
  controller: WorkbookController;
  frozen: boolean;
  toggleFrozen: () => void;
  paste: () => void;
  find: () => void;
}) {
  const { store, selected, current, invoke, perform, form, tabId } = controller;
  const disabled = !store.editable || form.pending;
  const style = (format: string, color?: string) => invoke("style", { format, ...(color && { color }) });
  function sum() {
    const { row, col } = selected.start;
    if (selected.height > 1 || selected.width > 1) {
      if (selected.end.row === MAX_ROWS) throw new Error("No row below this selection.");
      const next = address(selected.end.row + 1, col);
      if (store.get(tabId, next).input) throw new Error("Select a range with a blank cell beneath it.");
      const range = controller.values.range;
      controller.select(area(next));
      return store.edit(tabId, [{ address: next, input: "=SUM(" + range + ")" }]);
    }
    if (row < 2 || current.input) throw new Error("Select a blank cell beneath the numbers to add.");
    let top = row;
    while (top > 1 && store.result(tabId, address(top - 1, col)).type === "number") top--;
    if (top === row) throw new Error("Select a blank cell beneath the numbers to add.");
    return store.edit(tabId, [
      { address: current.address, input: "=SUM(" + address(top, col) + ":" + address(row - 1, col) + ")" },
    ]);
  }
  return (
    <div className="sheet-toolbar" role="group" aria-label="Spreadsheet tools">
      <Tool
        label="Undo"
        icon={Undo2}
        onClick={() => perform(() => store.undo())}
        disabled={disabled || !store.canUndo}
      />
      <Tool
        label="Redo"
        icon={Redo2}
        onClick={() => perform(() => store.undo(true))}
        disabled={disabled || !store.canRedo}
      />
      <span className="sheet-rule" />
      <Tool label="Paste values" icon={ClipboardPaste} onClick={paste} disabled={disabled} />
      <Tool label="AutoSum" icon={Sigma} onClick={() => perform(sum)} disabled={disabled} />
      <Tool
        label="Fill down"
        icon={ArrowDownToLine}
        onClick={() => invoke("fill")}
        disabled={disabled || selected.height < 2}
      />
      <span className="sheet-rule" />
      <Tool
        label="Currency"
        icon={DollarSign}
        active={current.style.format === "currency"}
        onClick={() => style("currency")}
        disabled={disabled}
      />
      <Tool
        label="Percent"
        icon={Percent}
        active={current.style.format === "percent"}
        onClick={() => style("percent")}
        disabled={disabled}
      />
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button size="sm" variant="ghost" className="sheet-number-menu" />}
          disabled={disabled}
          aria-label="Number format"
        >
          {numbers[current.style.format ?? "general"]}
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="sheet-menu">
          {Object.entries(numbers).map(([format, label]) => (
            <DropdownMenuItem key={format} onClick={() => style(format)}>
              {label}
              {format === (current.style.format ?? "general") && <Check className="ml-auto" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <span className="sheet-rule" />
      {effects.map(([key, label, icon]) => (
        <Tool
          key={key}
          label={label}
          icon={icon}
          disabled={disabled}
          active={!!current.style[key as keyof typeof current.style]}
          onClick={() => style(key)}
        />
      ))}
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" />}
          aria-label="Text and fill colors"
          title="Text and fill colors"
          disabled={disabled}
        >
          <PaintBucket />
        </DropdownMenuTrigger>
        <DropdownMenuContent className="sheet-menu sheet-colors">
          {[
            ["Fill", colors],
            ["Text", inks],
          ].map(([name, palette]) => (
            <div key={name as string}>
              {name === "Text" && <DropdownMenuSeparator />}
              {(palette as string[][]).map(([label, color]) => (
                <DropdownMenuItem
                  key={label}
                  onClick={() => style(name === "Fill" ? "fill" : "color", color)}
                >
                  <span className="sheet-swatch" style={{ backgroundColor: color }} />
                  {name as string} · {label}
                </DropdownMenuItem>
              ))}
            </div>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <Tool label="Clear formatting" icon={Eraser} onClick={() => style("clear")} disabled={disabled} />
      <span className="sheet-rule" />
      {alignments.map(([key, label, icon]) => (
        <Tool
          key={key}
          label={label}
          icon={icon}
          disabled={disabled}
          active={current.style.align === key}
          onClick={() => style(key)}
        />
      ))}
      <span className="sheet-rule" />
      <Tool
        label="Sort A to Z"
        icon={ArrowDownAZ}
        disabled={disabled || selected.height < 2}
        onClick={() => invoke("sortAscending")}
      />
      <Tool
        label="Sort Z to A"
        icon={ArrowDownZA}
        disabled={disabled || selected.height < 2}
        onClick={() => invoke("sortDescending")}
      />
      <Tool label="Freeze first column" active={frozen} icon={Snowflake} onClick={toggleFrozen} />
      <Tool label="Find in sheet" icon={Search} onClick={find} />
    </div>
  );
}

export function FormulaBar({
  controller,
  grid,
  formula,
}: {
  formula: FormulaEditor;
  controller: WorkbookController;
  grid: RefObject<DataGridHandle | null>;
}) {
  const { store, form, values, select, draft, commit, cancel, report } = controller;
  const [locator, setLocator] = useState<string | null>(null);
  const blur = useRef(false);
  const frame = useRef<number | undefined>(undefined);
  function cancelFocus() {
    if (frame.current !== undefined) cancelAnimationFrame(frame.current);
    frame.current = undefined;
  }
  useEffect(() => cancelFocus, []);
  function focusCell() {
    cancelFocus();
    const source = document.activeElement;
    // Grid already owns the selection. Moving it again on the next frame can
    // overwrite a faster follow-up jump or a user pressing an arrow key.
    frame.current = requestAnimationFrame(() => {
      frame.current = undefined;
      if (document.activeElement !== source) return;
      grid.current?.element
        ?.querySelector<HTMLElement>(".rdg-cell[aria-selected=true]")
        ?.focus({ preventScroll: true });
    });
  }
  function jump(range: string) {
    try {
      const next = area(range);
      select(next);
      focusCell();
    } catch (error) {
      report(error);
    }
    setLocator(null);
  }
  return (
    <div className="sheet-formula">
      <Input
        aria-label="Cell or range"
        value={locator ?? values.range}
        maxLength={21}
        spellCheck={false}
        onFocus={(e) => {
          cancelFocus();
          e.currentTarget.select();
        }}
        // During a fast round trip the next address can equal the last value
        // React tracked before blur. Keep even those native input events.
        onInput={(e) => {
          cancelFocus();
          setLocator(e.currentTarget.value.toUpperCase());
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            jump(e.currentTarget.value);
          } else if (e.key === "Escape") {
            setLocator(null);
            focusCell();
          }
        }}
        onBlur={() => setLocator(null)}
      />
      <Button
        className="sheet-fx"
        variant="ghost"
        size="icon-sm"
        disabled={!store.editable}
        aria-label="Insert function"
        aria-expanded={formula.browsing}
        title="All functions (Ctrl+Space)"
        onClick={formula.browse}
      >
        ƒx
      </Button>
      <div
        className="sheet-formula-input"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key !== "Escape" && event.key !== "Enter") return;
          event.preventDefault();
          blur.current = false;
          if (event.key === "Escape") cancel();
          else commit();
          focusCell();
        }}
        onFocus={() => {
          cancelFocus();
          blur.current = true;
        }}
        onBlur={(event) => {
          if (event.relatedTarget instanceof Element && event.relatedTarget.closest(".sheet-functions"))
            return;
          if (blur.current && draft) commit();
          blur.current = false;
        }}
      >
        <SemanticControl
          id="sheet-formula-bar"
          field={bookFields.input}
          value={values.input}
          disabled={!store.editable}
          change={(input) => form.change({ input })}
        />
      </div>
      {draft && store.editable && (
        <div className="sheet-cell-actions" onMouseDown={(e) => e.preventDefault()}>
          <Tool
            label="Cancel edit"
            icon={X}
            onClick={() => {
              cancel();
              controller.cellEditor.current?.(false, true);
              focusCell();
            }}
          />
          <Tool
            label="Apply cell"
            icon={Check}
            onClick={() => {
              commit();
              controller.cellEditor.current?.(false, true);
              focusCell();
            }}
          />
        </div>
      )}
    </div>
  );
}

export function Find({ controller, close }: { controller: WorkbookController; close: () => void }) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("");
  function next(direction: number) {
    const needle = query.trim().toLocaleLowerCase();
    if (!needle) return;
    const matches: Point[] = [];
    for (const cell of controller.store.displayed(controller.tabId)) {
      if (
        cell.display.toLocaleLowerCase().includes(needle) ||
        controller.store.get(controller.tabId, cell.address).input.toLocaleLowerCase().includes(needle)
      ) {
        matches.push(point(cell.address));
      }
    }
    if (!matches.length) {
      setResult("No matches");
      return;
    }
    matches.sort((a, b) => a.row - b.row || a.col - b.col);
    const index = matches.findIndex((p) => address(p.row, p.col) === controller.addr);
    const to = index < 0 ? 0 : (index + direction + matches.length) % matches.length;
    controller.select(rectangle(matches[to]));
    setResult(to + 1 + " of " + matches.length);
  }
  return (
    <div className="sheet-find">
      <Input
        autoFocus
        aria-label="Find in sheet"
        value={query}
        placeholder="Find in sheet"
        onChange={(e) => {
          setQuery(e.target.value);
          setResult("");
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") next(e.shiftKey ? -1 : 1);
          if (e.key === "Escape") close();
        }}
      />
      {result && <small role="status">{result}</small>}
      <Button size="sm" variant="outline" disabled={!query.trim()} onClick={() => next(1)}>
        Find next
      </Button>
      <Tool label="Close find" icon={X} onClick={close} />
    </div>
  );
}
