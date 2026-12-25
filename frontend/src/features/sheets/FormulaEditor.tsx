import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as PointerInput,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Combobox } from "@base-ui/react/combobox";
import { Popover } from "@base-ui/react/popover";
import { Search, X, CircleAlert, ChevronDown } from "lucide-react";
import type { DataGridHandle } from "react-data-grid";
import type { FormulaInfo } from "./calculation";
import { Button } from "@/components/ui/button";
import { MAX_CELL_CHARS, point, type Point } from "./model";
import type { WorkbookController } from "./use-workbook";
import {
  finishFormula,
  byName,
  categories,
  common,
  cycleAbsolute,
  formulaContext,
  insertFunction,
  movePoint,
  pointSpan,
  ranges,
  reference,
  replace,
  searchFunctions,
  signature,
  type Formula,
  type Insert,
  type Span,
} from "./formulas";
import "./formulas.css";

const directions: Record<string, [number, number]> = {
  ArrowLeft: [0, -1],
  ArrowRight: [0, 1],
  ArrowUp: [-1, 0],
  ArrowDown: [1, 0],
};
const formulaInput = (target: EventTarget | null): target is HTMLInputElement =>
  target instanceof HTMLInputElement && !!target.closest(".sheet-formula-input,.sheet-cell-edit");
const selection = (el: HTMLInputElement): Span => ({
  start: el.selectionStart ?? el.value.length,
  end: el.selectionEnd ?? el.value.length,
});
function cellAt(node: Element | null, root: HTMLElement | null) {
  const cell = node?.closest<HTMLElement>('[role="gridcell"]');
  const addr = cell?.querySelector<HTMLElement>("[data-sheet-cell]")?.dataset.sheetCell;
  return addr && root?.contains(cell!) ? point(addr) : undefined;
}

type Pointing = { first: Point; last: Point; span: Span; input: string };
type Session = { input: HTMLInputElement; span: Span };
export type FormulaEditor = ReturnType<typeof useFormulaEditor>;

// The input belongs to the existing grid or the formula bar. References and
// suggestions only patch that same draft; they never change the edited address.
export function useFormulaEditor(c: WorkbookController, grid: RefObject<DataGridHandle | null>) {
  const { values, store, tabId, addr, form, report } = c;
  const [session, setSession] = useState<Session>();
  const [sourceTab, setSourceTab] = useState<string>();
  const [browsing, setBrowsing] = useState(false);
  const [filter, setFilter] = useState("");
  const [muted, setMuted] = useState(false);
  const [composing, setComposing] = useState(false);
  const [index, setIndex] = useState(0);
  const [completion, setCompletion] = useState<{
    input: string;
    caret: number;
    version: number;
    data: FormulaInfo;
  }>();
  const pointer = useRef<number | null>(null);
  const picked = useRef(false);
  const lastPoint = useRef<Pointing | null>(null);
  const listId = useId();
  const input = values.input;
  const editing = Boolean(session && input.startsWith("=") && store.editable && !composing);
  const caret = session?.span.start ?? 0;
  const ctx = useMemo(() => formulaContext(editing ? input : "", caret), [editing, input, caret]);
  const source = editing ? c.book?.tabs.find((t) => t.id === sourceTab && t.id !== tabId) : undefined;
  const refs = useMemo(
    () =>
      editing
        ? ranges(input).filter((range) =>
            range.sheet ? range.sheet.toLowerCase() === (source ?? c.tab)?.name.toLowerCase() : !source,
          )
        : [],
    [editing, input, source, c.tab],
  );
  const current =
    completion?.input === input && completion.caret === caret && completion.version === c.version
      ? completion.data
      : undefined;
  const expected = current?.expecting;
  const preview = current?.preview;
  const previewInput =
    editing && !ctx.warning && !ctx.quoted && !ctx.prefix && !ctx.canPoint && !store.calculating
      ? finishFormula(input)
      : undefined;
  const arg = expected?.find((v) => typeof v === "object" && "Argument" in v);
  const active =
    arg && typeof arg === "object" && "Argument" in arg
      ? { name: arg.Argument[0].toUpperCase(), argument: arg.Argument[1] }
      : ctx.at;
  const fn = active ? byName.get(active.name) : undefined;
  const activeIndex = active ? active.argument - 1 : 0;
  const query = browsing ? filter : ctx.prefix;
  const matches = useMemo(() => (browsing || query ? searchFunctions(query) : []), [query, browsing]);
  const showList = Boolean(
    session && !composing && (browsing || (!muted && editing && query && !ctx.quoted)),
  );
  const selected = Math.min(index, Math.max(0, matches.length - 1));
  const candidate = matches[selected];
  useLayoutEffect(() => setIndex(0), [query, browsing]);
  useEffect(() => {
    if (!editing || (!ctx.at && !previewInput) || input.length > 4096 || store.calculationError) return;
    let live = true;
    const timer = window.setTimeout(
      () => {
        void store.complete(tabId, addr, input, caret, previewInput).then(
          (data) => {
            if (live) setCompletion({ input, caret, version: c.version, data });
          },
          () => {
            /* The synchronous cursor context also works while the engine is offline. */
          },
        );
      },
      previewInput ? 135 : 50,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [store, tabId, addr, input, editing, caret, ctx.at, c.version, previewInput]);
  const pending = useRef<{ el: HTMLInputElement; cursor: number; value: string } | undefined>(undefined);
  useLayoutEffect(() => {
    const patch = pending.current;
    if (!patch || patch.value !== input) return;
    pending.current = undefined;
    if (!patch.el.isConnected) return;
    patch.el.focus({ preventScroll: true });
    patch.el.setSelectionRange(patch.cursor, patch.cursor);
    if (patch.cursor === input.length) patch.el.scrollLeft = patch.el.scrollWidth;
  });
  function observe(el: HTMLInputElement) {
    const span = selection(el);
    setSession((old) =>
      old?.input === el && old.span.start === span.start && old.span.end === span.end
        ? old
        : { input: el, span },
    );
  }
  function reset() {
    pointer.current = null;
    lastPoint.current = null;
    setSourceTab(undefined);
    setSession(undefined);
    setBrowsing(false);
    setComposing(false);
    setMuted(false);
  }
  useLayoutEffect(reset, [tabId, addr]);
  function insert(change: Insert) {
    const el = session?.input;
    if (!el || !el.isConnected) return;
    if (change.input.length > MAX_CELL_CHARS) {
      report(new Error("The formula is too long."));
      return;
    }
    pending.current = { el, cursor: change.caret, value: change.input };
    form.change({ input: change.input });
    setSession({ input: el, span: { start: change.caret, end: change.caret } });
    setMuted(false);
  }
  function choose(item: Formula) {
    if (!session) return;
    lastPoint.current = null;
    setBrowsing(false);
    insert(insertFunction(input, session.span, item));
  }
  function browse() {
    if (!store.editable) return;
    if (browsing) {
      dismiss();
      return;
    }
    if (!session?.input.isConnected) {
      const bar = document.querySelector<HTMLInputElement>(".sheet-formula-input input");
      if (!bar) return;
      bar.focus({ preventScroll: true });
      bar.select();
      observe(bar);
    }
    setFilter(ctx.prefix);
    setBrowsing(true);
    setMuted(false);
  }
  function dismiss() {
    setBrowsing(false);
    setMuted(true);
    session?.input.focus({ preventScroll: true });
  }
  useEffect(() => {
    if (!browsing) return;
    const outside = (event: PointerEvent) => {
      if (
        !(event.target instanceof Element) ||
        event.target.closest(".sheet-fx,.sheet-functions,.sheet-assist")
      )
        return;
      setBrowsing(false);
      if (!event.target.closest(".sheet-cell-edit,.sheet-formula-input")) setSession(undefined);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [browsing]);

  function currentSpan(el: HTMLInputElement) {
    const previous = lastPoint.current;
    return pointSpan(el.value, selection(el), previous?.input === el.value ? previous.span : undefined);
  }
  // A sheet tab can temporarily choose a reference source. Only the rendered
  // cells change. The form, revision, presence and commit stay on the target.
  const pointing = Boolean(editing && session && (source || (c.draft && pointSpan(input, session.span))));
  function switchSource(next: string) {
    if (!pointing || !session) return false;
    const bar = document.querySelector<HTMLInputElement>(".sheet-formula-input input");
    if (!bar) return false;
    const span = session.span;
    if (c.cellEditor.current) flushSync(() => c.cellEditor.current?.(false, false));
    bar.focus({ preventScroll: true });
    bar.setSelectionRange(span.start, span.end);
    observe(bar);
    setBrowsing(false);
    setSourceTab(next === tabId ? undefined : next);
    setMuted(true);
    return true;
  }
  function pick(first: Point, last: Point, span: Span, text: string) {
    const result = replace(
      text,
      span,
      reference(first, last, text[span.start - 1] === "!" ? undefined : source?.name),
    );
    lastPoint.current = { first, last, span: result.span, input: result.input };
    insert(result);
  }
  function onPointerDownCapture(event: PointerInput<HTMLElement>) {
    picked.current = false;
    if (!(event.target instanceof Element) || event.button !== 0) return;
    if (pointing && event.target.closest('.sheet-tabs [role="tab"]')) {
      event.preventDefault();
      return;
    }
    if (event.target.closest(".sheet-formula-input") && c.cellEditor.current) {
      // End only the inline editor before RDG sees an outside mousedown.
      // The shared input and its original revision remain a single draft.
      flushSync(() => c.cellEditor.current?.(false, false));
      return;
    }
    // Cancel the compatibility mousedown before the grid schedules an
    // outside-click commit. Never steal focus from the formula's caret.
    if (event.target.closest(".sheet-assist,.sheet-fx,.sheet-cell-actions,.sheet-functions")) {
      if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
      return;
    }
    if (!editing || !session || browsing || !session.input.isConnected) return;
    const target = cellAt(event.target, grid.current?.element ?? null);
    if (!target) return;
    const span = currentSpan(session.input);
    if (!span) {
      if (source) {
        event.preventDefault();
        event.stopPropagation();
        picked.current = true;
        setSourceTab(undefined);
      }
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    picked.current = true;
    pointer.current = event.pointerId;
    const anchor = event.shiftKey && lastPoint.current?.input === input ? lastPoint.current.first : target;
    pick(anchor, target, span, session.input.value);
  }
  // A rapid tap on a suggestion followed by the cell beneath it can still
  // generate dblclick after pointerup. RDG would start editing the source cell.
  function suppressGridClick(event: MouseEvent<HTMLElement>) {
    if (!picked.current || !(event.target instanceof Element)) return;
    if (!cellAt(event.target, grid.current?.element ?? null)) return;
    event.preventDefault();
    event.stopPropagation();
  }
  // Document listeners keep a range drag intact even when the pointer leaves
  // the original cell, including touch, where browsers capture the first hit.
  const drag = useRef<(event: PointerEvent) => boolean>(() => false);
  drag.current = (event) => {
    if (pointer.current !== event.pointerId) return false;
    const previous = lastPoint.current;
    const root = grid.current?.element;
    if (!previous || !root) return false;
    const box = root.getBoundingClientRect();
    // Keep picking the last visible data cell while the virtual grid scrolls.
    // The frozen row-number gutter and column headings are never references.
    const left = box.left + (root.querySelector(".sheet-row-id")?.getBoundingClientRect().width ?? 55) + 3;
    const top =
      box.top + (root.querySelector('[role="columnheader"]')?.getBoundingClientRect().height ?? 28) + 3;
    const right = box.left + root.clientWidth - 3;
    const bottom = box.top + root.clientHeight - 3;
    const x = Math.max(left, Math.min(right, event.clientX));
    const y = Math.max(top, Math.min(bottom, event.clientY));
    const target = cellAt(document.elementFromPoint(x, y), root);
    if (target && (target.row !== previous.last.row || target.col !== previous.last.col))
      pick(previous.first, target, previous.span, previous.input);
    const speed = (delta: number) =>
      delta && Math.sign(delta) * Math.min(30, Math.ceil(Math.abs(delta) / 3) + 4);
    if (x === event.clientX && y === event.clientY) return false;
    const { scrollLeft, scrollTop } = root;
    root.scrollBy(speed(event.clientX - x), speed(event.clientY - y));
    return root.scrollLeft !== scrollLeft || root.scrollTop !== scrollTop;
  };
  useEffect(() => {
    let frame = 0;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== pointer.current) return;
      cancelAnimationFrame(frame);
      const tick = () => {
        if (drag.current(event)) frame = requestAnimationFrame(tick);
      };
      tick();
    };
    const release = (event?: Event) => {
      if (event instanceof PointerEvent && pointer.current !== event.pointerId) return;
      cancelAnimationFrame(frame);
      pointer.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    window.addEventListener("blur", release);
    return () => {
      release();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
      window.removeEventListener("blur", release);
    };
  }, []);
  function keys(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || composing) return;
    const target = event.target;
    const writing = formulaInput(target);
    if (!writing && !browsing) return;
    const stop = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.key === " " && event.ctrlKey) {
      stop();
      browse();
      return;
    }
    if (showList) {
      if (event.key === "Escape") {
        stop();
        dismiss();
        return;
      }
      if (browsing && event.key !== "Tab") return;
      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        stop();
        setIndex(
          (selected + (event.key === "ArrowDown" ? 1 : -1) + matches.length) % Math.max(matches.length, 1),
        );
        return;
      }
      if ((event.key === "Enter" || (event.key === "Tab" && !event.shiftKey)) && candidate) {
        stop();
        choose(candidate);
        return;
      }
    }
    if (!writing || !editing || !session) return;
    if (event.key === "F4") {
      const next = cycleAbsolute(input, selection(target).start);
      if (next) {
        stop();
        lastPoint.current = null;
        insert(next);
      }
      return;
    }
    if (event.key === "Escape") {
      reset();
      return;
    }
    const step = directions[event.key];
    if (step && !event.metaKey && !event.ctrlKey && !event.altKey) {
      const previous = lastPoint.current;
      const span = currentSpan(target);
      if (span && (ctx.canPoint || (previous?.input === input && previous.span.end === span.end))) {
        stop();
        const cont = previous?.input === input && previous.span.end === span.end;
        const next = movePoint(cont ? previous.last : point(addr), ...step);
        pick(cont && event.shiftKey ? previous.first : next, next, span, input);
        grid.current?.scrollToCell({ rowIdx: next.row - 1, idx: next.col });
      }
    }
  }
  const listeners = {
    onPointerDownCapture,
    onMouseDownCapture: suppressGridClick,
    onClickCapture: suppressGridClick,
    onDoubleClickCapture: suppressGridClick,
    onKeyDownCapture: keys,
    onFocusCapture: (e: FocusEvent<HTMLElement>) => {
      if (formulaInput(e.target)) {
        observe(e.target);
        setMuted(false);
      }
    },
    onBlurCapture: (e: FocusEvent<HTMLElement>) => {
      if (!formulaInput(e.target)) return;
      if (e.relatedTarget instanceof Element && e.relatedTarget.closest(".sheet-functions")) return;
      if (!browsing) reset();
    },
    onSelectCapture: (e: { target: EventTarget }) => {
      if (formulaInput(e.target)) observe(e.target);
    },
    onChangeCapture: (e: { target: EventTarget }) => {
      if (!formulaInput(e.target)) return;
      lastPoint.current = null;
      setMuted(false);
      observe(e.target);
    },
    onCompositionStartCapture: () => setComposing(true),
    onCompositionEndCapture: () => setComposing(false),
  };
  useLayoutEffect(() => {
    const el = session?.input;
    if (!el || !showList || browsing) return;
    el.setAttribute("aria-autocomplete", "list");
    el.setAttribute("aria-controls", listId + "-list");
    if (candidate) el.setAttribute("aria-activedescendant", listId + "-" + selected);
    return () => {
      el.removeAttribute("aria-autocomplete");
      el.removeAttribute("aria-controls");
      el.removeAttribute("aria-activedescendant");
    };
  }, [session?.input, showList, browsing, listId, selected, candidate]);

  return {
    listeners,
    source,
    switchSource,
    editing,
    refs,
    browsing,
    browse,
    showList,
    hint: editing ? (
      <div className="sheet-assist" role="status">
        {source && (
          <strong>
            Editing {c.tab?.name}!{addr}
          </strong>
        )}
        {preview?.display && (
          <strong className="sheet-preview-result" data-error={preview.error} aria-label="Formula preview">
            = {preview.display}
          </strong>
        )}
        {ctx.warning ? (
          <span className="sheet-formula-problem">
            <CircleAlert size={15} />
            {ctx.warning}
          </span>
        ) : fn ? (
          <>
            <code>
              {fn.name}(
              {fn.args.map((a, i) => (
                <span key={i} data-current={i === Math.min(activeIndex, fn.args.length - 1)}>
                  {i > 0 ? ", " : ""}
                  {a}
                </span>
              ))}
              )
            </code>
            <span>{fn.summary}</span>
          </>
        ) : query && candidate ? (
          <code>{signature(candidate)}</code>
        ) : query && !matches.length ? (
          <span className="sheet-formula-problem">No function matches “{query}”.</span>
        ) : ctx.canPoint ? (
          <>
            <span>Pick a cell or drag a range</span>
            {common.slice(0, 6).map((fn) => (
              <Button key={fn.name} size="xs" variant="ghost" onClick={() => choose(fn)}>
                {fn.name}
              </Button>
            ))}
          </>
        ) : (
          <span>
            {ctx.open
              ? "Close the current expression or press Enter to finish."
              : "Enter to apply · Esc to cancel"}
          </span>
        )}
        <Button size="xs" variant="ghost" onClick={browse}>
          All functions <ChevronDown />
        </Button>
      </div>
    ) : null,
    menu:
      showList && session ? (
        <FunctionList
          anchor={session.input}
          highlight={setIndex}
          id={listId}
          matches={matches}
          selected={selected}
          query={query}
          browsing={browsing}
          filter={setFilter}
          dismiss={dismiss}
          choose={choose}
        />
      ) : null,
  };
}

function FunctionList({
  anchor,
  highlight,
  id,
  matches,
  selected,
  query,
  browsing,
  filter,
  dismiss,
  choose,
}: {
  anchor: HTMLInputElement;
  highlight: (index: number) => void;
  id: string;
  matches: Formula[];
  selected: number;
  query: string;
  browsing: boolean;
  filter: (v: string) => void;
  dismiss: () => void;
  choose: (item: Formula) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const filterInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (browsing) filterInput.current?.focus({ preventScroll: true });
  }, [browsing]);
  useLayoutEffect(() => {
    const node = list.current?.children[selected] as HTMLElement | undefined;
    node?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [selected, query]);
  const fn = matches[selected];
  return (
    <Popover.Root open modal={false}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          align="start"
          side="bottom"
          sideOffset={4}
          collisionPadding={8}
          className="z-[65]"
        >
          <Popover.Popup
            initialFocus={false}
            finalFocus={false}
            className="sheet-functions"
            aria-label="Function suggestions"
          >
            <Combobox.Root<Formula>
              inline
              open
              id={id}
              autoHighlight={browsing}
              items={matches}
              filteredItems={matches}
              value={null}
              inputValue={query}
              itemToStringLabel={(item) => item.name}
              onItemHighlighted={(item, details) => {
                if (item && (browsing || details.reason === "pointer")) highlight(matches.indexOf(item));
              }}
              onInputValueChange={(value, details) => {
                if (details.reason === "input-change" || details.reason === "input-clear") filter(value);
              }}
              onValueChange={(item) => {
                if (item) choose(item);
              }}
            >
              {browsing && (
                <div className="sheet-function-search">
                  <Search size={16} />
                  <Combobox.Input
                    autoFocus
                    ref={filterInput}
                    aria-label="Find a function"
                    placeholder="Search names or keywords"
                    className="rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  />
                  <Button aria-label="Close functions" variant="ghost" size="icon-xs" onClick={dismiss}>
                    <X />
                  </Button>
                </div>
              )}
              <div className="sheet-function-title">
                <strong>
                  {matches.length} {matches.length === 1 ? "function" : "functions"}
                </strong>
                <span>↑ ↓ to browse · Tab to insert</span>
              </div>
              <Combobox.List
                id={id + "-list"}
                aria-label="Functions"
                className="sheet-function-results"
                ref={list}
              >
                {(item: Formula, i: number) => (
                  <Combobox.Item
                    index={i}
                    value={item}
                    data-current={i === selected}
                    aria-label={item.name}
                    title={signature(item) + " — " + item.summary}
                    key={item.name}
                  >
                    <strong>{item.name}</strong>
                    <span>{categories[item.group]}</span>
                  </Combobox.Item>
                )}
              </Combobox.List>
              {fn ? (
                <div className="sheet-function-help">
                  <code>{signature(fn)}</code>
                  <p>{fn.summary}</p>
                </div>
              ) : (
                <p className="sheet-function-help">
                  No matching function. Try a shorter name or another keyword.
                </p>
              )}
            </Combobox.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
