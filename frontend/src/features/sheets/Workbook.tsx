import type { EmbeddedForm } from "@/lib/pages/use-form";
import { useSemanticObject } from "@/features/chat/object-context";
import { clip, objectPath } from "@/features/chat/semantic-objects";
import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  CircleAlert,
  CloudCheck,
  Download,
  Ellipsis,
  FileSpreadsheet,
  FileText,
  Link2,
  LoaderCircle,
  Pencil,
  Plus,
  RotateCw,
  Trash2,
  UserPlus,
  UsersRound,
  X,
} from "lucide-react";
import type { DataGridHandle } from "react-data-grid";
import { Tabs } from "@/components/omni/navigation";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { safeCsvValue, serializeDelimited } from "./delimited";
import { type Panel, WorkbookDialog } from "./Dialogs";
import { Grid } from "./Grid";
import { address, addresses, area, point, rangeName, rectangle, workbookLink } from "./model";
import { selectionColor } from "./presence";
import { useFormulaEditor } from "./FormulaEditor";
import { Find, FormulaBar, Toolbar } from "./Toolbar";
import { useWorkbook, type WorkbookController } from "./use-workbook";
import "./workbook.css";

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename.replace(/[/\\:*?"<>|]/g, "-");
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function exportCsv({ store, tabId, tab }: WorkbookController) {
  let rows = 1,
    cols = 1;
  for (const cell of store.displayed(tabId)) {
    const p = point(cell.address);
    rows = Math.max(rows, p.row);
    cols = Math.max(cols, p.col);
  }
  if (rows * cols > 1_000_000)
    throw new Error("This worksheet is too wide or long for CSV. Download XLSX instead.");
  const data = Array.from({ length: rows }, (_, i) =>
    Array.from({ length: cols }, (_, j) => {
      const item = store.result(tabId, address(i + 1, j + 1));
      return safeCsvValue(item.display, item.type === "number");
    }),
  );
  download(
    new Blob(["\uFEFF", serializeDelimited(data, ",")], { type: "text/csv;charset=utf-8" }),
    tab!.name + ".csv",
  );
}

function Stats({ c }: { c: WorkbookController }) {
  if (c.selected.size === 1) return <span>{c.book!.cellCount.toLocaleString("en")} populated cells</span>;
  let count = 0,
    sum = 0,
    numeric = 0;
  for (const addr of addresses(c.selected)) {
    const result = c.store.result(c.tabId, addr);
    if (result.display) count++;
    if (result.type !== "number") continue;
    const value = Number(result.display.replace(/[$,%]/g, ""));
    if (Number.isFinite(value)) {
      sum += value / (result.display.endsWith("%") ? 100 : 1);
      numeric++;
    }
  }
  const decimal = new Intl.NumberFormat("en", { maximumFractionDigits: 6 });
  return (
    <>
      <span>Count {count}</span>
      {numeric > 0 && (
        <>
          <span>Average {decimal.format(sum / numeric)}</span>
          <span>Sum {decimal.format(sum)}</span>
        </>
      )}
    </>
  );
}

export default function Workbook({ id, userId, embedded }: { id: string; userId: string; embedded?: EmbeddedForm }) {
  const c = useWorkbook(id, userId, embedded);
  const { store, form } = c;
  const [panel, setPanel] = useState<Panel | null>(null);
  useLayoutEffect(() => {
    if (embedded) embedded.busy = !!(panel || form.pending || store.pending || store.savingStructure || (store.editable && c.draft) || store.blocked);
  });
  // A linked preview uses this same controller and save queue without
  // mounting a grid, registering a selection or taking keyboard focus.
  if (embedded?.presentation === "preview") return null;
  return <WorkbookView {...{ id, embedded, c, panel, setPanel }} />;
}

function WorkbookView({ id, embedded, c, panel, setPanel }: {
  id: string;
  embedded?: EmbeddedForm;
  c: WorkbookController;
  panel: Panel | null;
  setPanel: (next: Panel | null) => void;
}) {
  const { store, book, tab, tabId, form, perform, sync, selected, notice, setNotice } = c;
  useSemanticObject(() => {
    if (!book || book.id!==id || !tab || store.blocked) return null;
    const range = rangeName(selected);
    const workbook = objectPath("workbook", id);
    const path = workbook + "/tabs/" + tabId + "/ranges/" + range.replace(":", "-");
    const cells = addresses(selected, 20).map(address => {
      const input = clip(store.get(tabId,address).input, 256);
      const result = store.result(tabId,address);
      const display = clip(result.display,256);
      return {address,input:input.text,display:display.text,type:result.type,truncated:input.truncated||display.truncated};
    });
    return {type:"range", path, name:book.title+" · "+tab.name+"!"+range, revision:book.revision, cells};
  });
  const [frozen, setFrozen] = useState(false);
  const [finding, setFinding] = useState(false);
  const [copied, setCopied] = useState(false);
  const [exporting, setExporting] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const tabMenu = useRef<HTMLButtonElement>(null);
  const tabStrip = useRef<HTMLDivElement>(null);
  const grid = useRef<DataGridHandle>(null);
  const formula = useFormulaEditor(c, grid);
  const shownTabId = formula.source?.id ?? tabId;
  useLayoutEffect(() => {
    tabStrip.current
      ?.querySelector('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [shownTabId]);
  const { hash } = useLocation();
  const back = !embedded && (
    <Link
      className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
      aria-label="Back to documents"
      title="Back to documents"
      to={{ pathname: "/docs", hash }}
    >
      <ArrowLeft />
    </Link>
  );
  if (!book && store.error)
    return (
      <div className="sheet-empty" role="alert">
        <CircleAlert />
        {store.error}
        <div className="flex gap-2">
          {back}
          <Button onClick={() => void store.refresh()} variant="outline">
            Retry
          </Button>
        </div>
      </div>
    );
  if (!book || !form.ready || !tab)
    return (
      <div className="sheet-empty" role="status">
        Opening spreadsheet…
      </div>
    );
  const owner = !embedded && book.role === "owner";
  const disabled = !store.editable || !!store.pending || form.pending;
  const canDownload = !store.calculating && !store.calculationError && !exporting;
  function open(panel: Panel, target: HTMLElement | null) {
    trigger.current = target;
    setNotice("");
    const values: Record<string, unknown> = {};
    if (panel === "rename") values.name = book!.title;
    if (panel === "renameTab") values.name = tab!.name;
    if (panel === "addTab") {
      let i = 1;
      const names = new Set(book!.tabs.map((sheet) => sheet.name.toLowerCase()));
      while (names.has("sheet" + i)) i++;
      values.name = "Sheet" + i;
    }
    if (panel === "share") Object.assign(values, { userId: null, role: "viewer" });
    if (panel === "paste") values.pasteText = "";
    form.change(values);
    setPanel(panel);
  }
  function close(saved = false) {
    setPanel(null);
    if (!saved) form.change({ name: "", pasteText: "", userId: null, role: "viewer" });
  }
  function copyLink() {
    perform(async () => {
      await navigator.clipboard.writeText(workbookLink(window.location.origin, id, tabId, selected));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  }
  function exportXlsx() {
    perform(async () => {
      setExporting(true);
      try {
        const bytes = await store.download();
        download(
          new Blob([new Uint8Array(bytes)], {
            type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          }),
          book!.title + ".xlsx",
        );
      } finally {
        setExporting(false);
      }
    });
  }
  function keys(event: KeyboardEvent) {
    if (panel) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      event.preventDefault();
      setFinding(true);
    }
  }
  const index =
    store.blocked || store.error ? "warning" : store.pending || store.savingStructure ? "saving" : "ok";
  return (
    <section
      {...formula.listeners}
      data-formula-editing={formula.editing}
      className="sheet-workbook"
      aria-label={"Workbook " + book.title}
      onKeyDown={keys}
    >
      <header className="sheet-top">
        {back}
        <span className="sheet-file-icon">
          <FileSpreadsheet size={19} />
        </span>
        <Button
          className="sheet-doc-title"
          variant="ghost"
          aria-label={"Rename " + book.title}
          title={book.title}
          disabled={disabled}
          onClick={(e) => open("rename", e.currentTarget)}
        >
          <span>{book.title}</span>
          <Pencil />
        </Button>
        <span className="sheet-save" data-state={index} role="status">
          {index === "warning" ? (
            <CircleAlert />
          ) : index === "saving" ? (
            <LoaderCircle className="animate-spin" />
          ) : (
            <CloudCheck />
          )}
          <span>{sync}</span>
        </span>
        {book.role === "viewer" && <span className="sheet-viewer">View only</span>}
        <span className="flex-1" />
        {c.participants.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="ghost" size="sm" className="sheet-participants" />}
              aria-label="Active editors"
              title={c.participants.map((p) => p.name + " · " + p.range).join(", ")}
            >
              <UsersRound />
              {c.participants.length}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="sheet-menu">
              {c.participants.map((p) => (
                <DropdownMenuItem
                  key={p.userId}
                  disabled={c.draft || form.pending}
                  onClick={() => c.select(area(p.range), p.tabId)}
                >
                  <span
                    aria-hidden="true"
                    className="sheet-presence-dot"
                    style={{ backgroundColor: selectionColor(p.userId) }}
                  />
                  <span className="truncate">{p.name}</span>
                  <span className="ml-auto text-xs text-muted-foreground">
                    {book.tabs.find((t) => t.id === p.tabId)?.name} · {p.range}
                  </span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          book.members.length > 0 && (
            <span className="sheet-members" title={book.members.map((m) => m.name).join(", ")}>
              {book.members.slice(0, 3).map((person) => (
                <span key={person.id}>{person.name[0]?.toUpperCase()}</span>
              ))}
              {book.members.length > 3 && <span>+{book.members.length - 3}</span>}
            </span>
          )
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          title={copied ? "Link copied" : "Copy link to " + tab.name + " · " + c.values.range}
          aria-label="Copy workbook link"
          onClick={copyLink}
        >
          {copied ? <Check /> : <Link2 />}
        </Button>
        {owner && (
          <Button
            variant="default"
            size="sm"
            onClick={(e) => open("share", e.currentTarget)}
            disabled={disabled}
          >
            <UserPlus />
            Share
          </Button>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={menu}
            aria-label="Workbook menu"
            render={<Button size="icon-sm" variant="ghost" />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="sheet-menu">
            <DropdownMenuItem disabled={disabled} onClick={() => open("rename", menu.current)}>
              <Pencil />
              Rename spreadsheet
            </DropdownMenuItem>
            <DropdownMenuItem onClick={exportXlsx} disabled={!canDownload}>
              <Download />
              Download XLSX
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => perform(() => exportCsv(c))} disabled={!canDownload}>
              <FileText />
              Download sheet as CSV
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => store.recalculate()}>
              <RotateCw />
              Recalculate
            </DropdownMenuItem>
            {owner && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  variant="destructive"
                  disabled={disabled}
                  onClick={() => open("archive", menu.current)}
                >
                  <Trash2 />
                  Move to trash
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <div className="sheet-tool-area">
        <Toolbar
          controller={c}
          frozen={frozen}
          toggleFrozen={() => setFrozen((value) => !value)}
          find={() => setFinding((v) => !v)}
          paste={() => open("paste", document.activeElement as HTMLElement)}
        />
        {formula.hint}
      </div>
      <FormulaBar controller={c} grid={grid} formula={formula} />
      {formula.menu}
      {finding && <Find controller={c} close={() => setFinding(false)} />}
      {store.blocked ? (
        <div className="sheet-warning" role="alert">
          <CircleAlert />
          <span>
            {store.blocked.message}{" "}
            {store.recoveryError
              ? "Keep this tab open until your changes are saved."
              : "Your edits are still here."}
          </span>
          {!store.blocked.conflict && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setNotice("");
                form.change({});
                store.retry();
              }}
            >
              Retry
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={(e) => open("review", e.currentTarget)}>
            Review changes
          </Button>
        </div>
      ) : store.error || store.calculationError ? (
        <div className="sheet-warning" role="alert">
          <CircleAlert />
          <span>{store.error || store.calculationError}</span>
          <Button
            size="sm"
            variant="outline"
            onClick={() => (store.error ? void store.refresh() : store.recalculate())}
          >
            Retry
          </Button>
        </div>
      ) : (
        !panel &&
        (notice || form.error) && (
          <div className="sheet-warning" role="alert">
            <CircleAlert />
            <span>{notice || form.error}</span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="Dismiss"
              onClick={() => {
                setNotice("");
                form.change({});
              }}
            >
              <X />
            </Button>
          </div>
        )
      )}
      <Grid
        key={tabId}
        controller={c}
        grid={grid}
        frozen={frozen}
        refs={formula.refs}
        source={formula.source}
      />
      <footer className="sheet-bottom">
        <Button
          aria-label="Add worksheet"
          title="Add worksheet"
          size="icon-sm"
          variant="ghost"
          disabled={disabled || book.tabs.length >= 32}
          onClick={(e) => open("addTab", e.currentTarget)}
        >
          <Plus />
        </Button>
        <div ref={tabStrip} className="sheet-tabs">
          <Tabs
            label="Worksheets"
            items={book.tabs.map((sheet) => ({ value: sheet.id, label: sheet.name, content: null }))}
            value={shownTabId}
            onChange={(next) => {
              if (!formula.switchSource(next)) c.select(rectangle({ row: 1, col: 1 }), next);
            }}
          />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger
            ref={tabMenu}
            render={<Button variant="ghost" size="icon-sm" />}
            aria-label="Worksheet menu"
            title="Worksheet menu"
          >
            <ChevronDown />
          </DropdownMenuTrigger>
          <DropdownMenuContent side="top" className="sheet-menu">
            <DropdownMenuItem disabled={disabled} onClick={() => open("renameTab", tabMenu.current)}>
              <Pencil />
              Rename worksheet
            </DropdownMenuItem>
            <DropdownMenuItem
              variant="destructive"
              disabled={disabled || book.tabs.length < 2}
              onClick={() => open("deleteTab", tabMenu.current)}
            >
              <Trash2 />
              Delete worksheet
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <div className="sheet-stats" aria-label="Selection summary">
          {store.calculating ? (
            <span role="status">{store.loadingFormulas ? "Loading formulas…" : "Calculating…"}</span>
          ) : (
            <Stats c={c} />
          )}
          <span className="sheet-address">{selected.size > 1 ? selected.size + " cells" : c.addr}</span>
        </div>
      </footer>
      {panel && <WorkbookDialog c={c} panel={panel} close={close} target={trigger} />}
    </section>
  );
}
