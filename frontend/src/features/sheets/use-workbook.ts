import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { useApi } from "@/lib/api";
import { useOfficeConnection, useOfficeEvents } from "@/lib/office-events";
import { useOfficeDraft } from "@/lib/office-draft";
import { usePageForm, type EmbeddedForm, type FormController } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import type { RegisteredPerson } from "@/components/omni/people-source";
import { finishFormula } from "./formulas";
import { matrix, parseDelimited, serializeDelimited } from "./delimited";
import {
  address,
  addresses,
  area,
  linkedSelection,
  message,
  rangeName,
  styled,
  topLeft,
  type Access,
  type Area,
  type Edit,
  type Structure,
  type Style,
} from "./model";
import { docsPage } from "../docs/schema";
import { workbookPage } from "./schema";
import { WorkbookStore } from "./store";
import { useSheetPresence } from "./presence";

interface Values {
  tabId: string;
  range: string;
  input: string;
  pasteText: string;
  name: string;
  format: string;
  color: string;
  userId: string | null;
  role: Access["role"];
}
interface Basis {
  tabId: string;
  addr: string;
  input: string;
  revision: number;
}
const original = (store: WorkbookStore, tabId: string, addr: string): Basis => ({
  tabId,
  addr,
  input: store.get(tabId, addr).input,
  revision: store.meta?.revision ?? 0,
});

export function useWorkbook(id: string, userId: string, embedded?: EmbeddedForm) {
  const { search, state } = useLocation();
  const [store] = useState(() => new WorkbookStore(id, userId, embedded ? undefined : state?.fileTicket));
  const version = useSyncExternalStore(store.subscribe, store.snapshot);
  const [notice, setNotice] = useState("");
  const openedLink = useRef<string | undefined>(undefined);
  const basis = useRef<Basis>(original(store, "", "A1"));
  const cellEditor = useRef<((commit?: boolean, focus?: boolean) => void) | null>(null);
  const refreshTimer = useRef<number | undefined>(undefined);
  const navigate = useViewNavigation();
  const connection = useOfficeConnection();
  useEffect(() => store.start(), [store]);
  useEffect(() => () => clearTimeout(refreshTimer.current), []);
  useOfficeEvents("sheets", (changed) => {
    if (changed && changed !== id) return;
    refreshTimer.current ??= window.setTimeout(() => {
      refreshTimer.current = undefined;
      void store.refresh();
    }, 80);
  });

  const book = store.meta;
  const people = useApi<RegisteredPerson[]>(!embedded && book?.role === "owner" ? "/api/evaluators" : null);
  const choices =
    people.data
      ?.filter((user) => user.id !== userId)
      .map((user) => ({ value: user.id, label: user.displayName + " · " + user.email })) ?? [];
  const first = book?.tabs[0]?.id ?? "";
  const sync = store.blocked
    ? "Unsaved changes"
    : store.pending || store.savingStructure
      ? "Saving…"
      : store.error
        ? "Sync paused"
        : connection === "offline"
          ? "Offline"
          : connection === "recovering"
            ? "Reconnecting…"
            : "Saved";

  function save(values: Record<string, unknown>) {
    const tabId = String(values.tabId),
      addr = topLeft(area(String(values.range)));
    const base = basis.current;
    const expected = base.tabId === tabId && base.addr === addr ? base.revision : book?.revision;
    return store.edit(tabId, [{ address: addr, input: String(values.input) }], expected);
  }
  function structure(action: Structure["action"], values: Record<string, unknown>) {
    const change: Structure = { action };
    if (action === "rename" || action === "renameTab" || action === "addTab") {
      const name = String(values.name).trim();
      if (!name) throw new Error("Enter a name.");
      change.name = name;
    }
    if (action === "deleteTab" || action === "renameTab") change.tabId = String(values.tabId);
    return store.changeBook(change).then((receipt) => {
      if (action === "archive") navigate(docsPage, "main");
      else if (action === "addTab" || action === "deleteTab")
        form.change({ tabId: receipt.tabId ?? store.meta?.tabs[0].id, range: "A1", name: "" });
      else form.change({ name: "" });
      return receipt;
    });
  }
  const form: FormController = usePageForm({
    page: workbookPage,
    view: "main",
    embedded,
    ready: !!book,
    error: book ? undefined : store.error,
    initial: { tabId: first, input: store.get(first, "A1").input },
    options: () => ({
      tabs: book?.tabs.map((tab) => ({ value: tab.id, label: tab.name })) ?? [],
      people: choices,
    }),
    preparePatch: (patch, current) => {
      if (patch.id && patch.id !== id) throw new Error("Open the target workbook first.");
      if (!("range" in patch) && !("tabId" in patch)) return patch;
      const tabId = String(patch.tabId ?? current.tabId) || first;
      if (!store.meta?.tabs.some((tab) => tab.id === tabId))
        throw new Error("Select a worksheet in this workbook.");
      const selection = area(String(patch.range ?? (tabId !== current.tabId ? "A1" : current.range)) || "A1");
      const input = store.get(tabId, topLeft(selection)).input;
      return { input, ...patch, tabId, range: rangeName(selection) };
    },
    loaded: () => {
      if (!book || store.calculating) return undefined;
      const { tabId, range } = form.values as unknown as Values;
      const selected = area(range);
      return {
        workbook: book,
        sheets: book.tabs,
        members: book.members,
        participants,
        sync,
        cells: addresses(selected, 1000).map((addr) => ({
          ...store.get(tabId, addr),
          ...store.result(tabId, addr),
        })),
        truncated: selected.size > 1000,
        calculationError: store.calculationError,
      };
    },
    actions: {
      save: async (values) => save(values),
      clear: async (values) =>
        store.edit(
          String(values.tabId),
          addresses(area(String(values.range))).map((address) => ({ address, input: "" })),
        ),
      paste: async (values) => {
        const text = String(values.pasteText);
        if (!text) throw new Error("Paste some cells first.");
        const cells = matrix(parseDelimited(text, "\t"), area(String(values.range)).start);
        const receipt = await store.edit(String(values.tabId), cells);
        form.change({ pasteText: "" });
        return receipt;
      },
      style: async (values) => {
        const selected = addresses(area(String(values.range))),
          tab = String(values.tabId),
          format = String(values.format);
        const toggle = !store.get(tab, selected[0]).style[format as keyof Style];
        return store.edit(
          tab,
          selected.map((address) => ({
            address,
            style: styled(store.get(tab, address).style, format, String(values.color), toggle),
          })),
        );
      },
      fill: async (values) => store.fill(String(values.tabId), area(String(values.range))),
      sortAscending: async (values) => store.sort(String(values.tabId), area(String(values.range)), true),
      sortDescending: async (values) => store.sort(String(values.tabId), area(String(values.range)), false),
      rename: async (values) => structure("rename", values),
      addTab: async (values) => structure("addTab", values),
      renameTab: async (values) => structure("renameTab", values),
      deleteTab: async (values) => structure("deleteTab", values),
      archive: async (values) => structure("archive", values),
      share: async (values) => {
        if (!values.userId) throw new Error("Choose someone to share with.");
        const result = await store.changeBook({
          userId: String(values.userId),
          role: values.role as Access["role"],
        });
        form.change({ userId: null, role: "viewer" });
        return result;
      },
    },
  });
  const values = form.values as unknown as Values;
  const tabId = values.tabId || first;
  const tab = book?.tabs.find((sheet) => sheet.id === tabId);
  const selected = area(values.range);
  const addr = topLeft(selected);
  const current = store.get(tabId, addr);
  const draft = values.input !== current.input;
  const { participants, cursors } = useSheetPresence(
    store, embedded?.presentation !== "preview" && form.ready && !!tab, tabId, values.range,
  );
  useOfficeDraft(
    Boolean(store.pending || store.savingStructure || (book && form.ready && draft && store.editable)),
  );

  // Resolve only after membership and the real worksheet IDs have loaded.
  // Subsequent WebSocket refreshes must leave a newer human/Agent selection alone.
  useLayoutEffect(() => {
    if (embedded || !book || !form.ready || openedLink.current === search) return;
    openedLink.current = search;
    try {
      const position = linkedSelection(search, book.tabs);
      if (!position) return;
      if (draft) throw new Error("Finish editing this cell before opening another selection.");
      form.change(position);
    } catch (error) {
      setNotice(message(error));
    }
  }, [search, book, form.ready, draft]);

  useLayoutEffect(() => {
    if (!book || !form.ready) return;
    if (!tab) {
      form.change({ tabId: first, range: "A1" });
      return;
    }
    const prev = basis.current;
    if (prev.tabId !== tabId || prev.addr !== addr) {
      basis.current = original(store, tabId, addr);
    } else if (!draft || prev.input === values.input) {
      // Never replace a dirty formula bar after a socket event. A later save
      // will still carry the revision at which that draft was started.
      basis.current = original(store, tabId, addr);
      if (draft) form.change({ input: current.input });
    }
  }, [book, form.ready, tab, tabId, addr, draft, current.input, values.input, first, store]);

  function report(error: unknown) {
    setNotice(message(error));
  }
  function perform(task: () => unknown) {
    setNotice("");
    try {
      void Promise.resolve(task()).catch(report);
    } catch (error) {
      report(error);
    }
  }
  function select(next: Area, sheet = tabId) {
    setNotice("");
    form.change({ tabId: sheet, range: rangeName(next) });
  }
  function edit(edits: Edit[], revision?: number) {
    perform(() => store.edit(tabId, edits, revision));
  }
  function commit() {
    if (!draft) return;
    const input = finishFormula(values.input);
    if (input !== values.input) form.change({ input });
    perform(() => save({ ...form.values, input }));
  }
  function cancel() {
    form.change({ input: current.input });
    setNotice("");
  }
  function invoke(action: string, patch?: Record<string, unknown>) {
    setNotice("");
    void form.run(action, patch).catch(() => {});
  }
  function copy() {
    const rows: string[][] = [];
    for (let r = selected.start.row; r <= selected.end.row; r++) {
      const row: string[] = [];
      for (let c = selected.start.col; c <= selected.end.col; c++)
        row.push(store.result(tabId, address(r, c)).display);
      rows.push(row);
    }
    return serializeDelimited(rows, "\t");
  }
  return {
    store,
    version,
    book,
    choices,
    people,
    participants,
    cursors,
    tab,
    tabId,
    selected,
    addr,
    current,
    cellEditor,
    form,
    values,
    draft,
    sync,
    notice,
    setNotice,
    report,
    perform,
    select,
    edit,
    commit,
    cancel,
    invoke,
    copy,
  };
}
export type WorkbookController = ReturnType<typeof useWorkbook>;
