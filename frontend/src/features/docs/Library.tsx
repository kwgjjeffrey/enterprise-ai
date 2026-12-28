import { DocumentScreen, Workbook, TaskEditor } from "@/screens";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  ListChecks,
  NotebookPen,
  ChartColumn,
  Users,
  TableProperties,
  Folder,
  RotateCcw,
  LoaderCircle,
} from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { taskListsPage, taskListPage } from "../task-lists/schema";
import { ImportTasks } from "../task-lists/Import";
import { send, request } from "@/lib/api";
import { libraryPath, useDocsIntent, useDocsVisit } from "@/lib/docs-navigation";
import { usePageTransition } from "@/lib/page-transition";
import { useOfficeEvents, useOfficeConnection } from "@/lib/office-events";
import { readParams } from "@/lib/pages/contract";
import { usePageForm, type FormController } from "@/lib/pages/use-form";
import { pageUrl } from "@/lib/pages/navigation";
import { sheetsPage, workbookPage } from "../sheets/schema";
import { createBook, restoreBook, spreadsheetRead } from "../sheets/store";
import { templateData, templateTitles } from "../sheets/templates";
import { ImportSpreadsheet } from "../sheets/Import";
import type { Template } from "../sheets/model";
import { useOfficeResource } from "@/lib/office-resource";
import { LibraryTree } from "./LibraryTree";
import {
  ancestors,
  destinations,
  filingActions,
  type Kind,
  type LibraryItem,
  type Files,
  type FileKey,
} from "./filing";
import { docPage, docsPage } from "./schema";
import { FirstPage, type Creation } from "./FirstPage";
import { forgetInput, interruptedInputs, readOpening, stageOpening } from "./opening";
import { documentPath, errorMessage, write, type Receipt } from "./network";
import "./docs.css";
import "./library.css";

const templates = [
  { key: "meeting", kind: "document", name: "Meeting notes", Icon: NotebookPen },
  { key: "brief", kind: "document", name: "Project brief", Icon: ListChecks },
  { key: "budget", kind: "spreadsheet", name: templateTitles.budget, Icon: ChartColumn },
  { key: "tracker", kind: "spreadsheet", name: templateTitles.tracker, Icon: TableProperties },
  { key: "pipeline", kind: "spreadsheet", name: templateTitles.pipeline, Icon: Users },
] as const;
function editor(kind: Kind) {
  return kind === "taskList" ? TaskEditor : kind === "document" ? DocumentScreen : Workbook;
}
function fileUrl(kind: Kind, id: string) {
  return pageUrl(kind === "taskList" ? taskListPage : kind === "document" ? docPage : workbookPage, "main", {
    id,
  });
}
const modified = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const today = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

function DocumentRow({
  item,
  open,
  hash,
  restore,
  busy,
}: {
  item: LibraryItem;
  open: () => void;
  hash: string;
  restore: () => void;
  busy: boolean;
}) {
  const intent = useDocsIntent();
  const date = new Date(item.updatedAt);
  const sheet = item.kind === "spreadsheet";
  const tasks = item.kind === "taskList";
  const Icon = tasks ? ListChecks : sheet ? FileSpreadsheet : FileText;
  const destination = fileUrl(item.kind, item.id);
  const warm = item.kind === "document" ? intent?.(destination) : undefined;
  const content = (
    <>
      <span className="docs-glyph" data-kind={item.kind}>
        <Icon size={19} />
      </span>
      <span className="docs-summary">
        <strong>{item.title}</strong>
        <span>
          {sheet
            ? "Spreadsheet" +
              (item.cellCount
                ? " · " + item.cellCount.toLocaleString() + (item.cellCount === 1 ? " cell" : " cells")
                : "")
            : tasks
              ? "Task list · " + item.excerpt + (item.excerpt === "1" ? " task" : " tasks")
              : "Document" + (item.excerpt ? " · " + item.excerpt : "")}
        </span>
      </span>
      <span className="docs-owner">{item.ownerName}</span>
      <span className="docs-role">
        {item.archived
          ? "Archived"
          : item.role === "owner"
            ? "Owner"
            : item.role === "editor"
              ? "Can edit"
              : "Can view"}
      </span>
      <time dateTime={date.toISOString()} title={date.toLocaleString()}>
        {(date.toDateString() === new Date().toDateString() ? today : modified).format(date)}
      </time>
    </>
  );
  return item.archived ? (
    <div className="docs-row docs-archived">
      {content}
      <Button
        variant="outline"
        size="sm"
        aria-label={"Restore " + item.title}
        title="Restore"
        disabled={busy}
        onClick={restore}
      >
        <RotateCcw />
        <span>Restore</span>
      </Button>
    </div>
  ) : (
    <Link
      to={{ pathname: destination, hash }}
      className="docs-row"
      {...warm}
      onPointerEnter={() => {
        editor(item.kind).preload();
        warm?.onPointerEnter();
      }}
      onFocus={() => {
        editor(item.kind).preload();
        warm?.onFocus();
      }}
      onClick={(event) => {
        if (event.button || event.metaKey || event.altKey || event.shiftKey || event.ctrlKey) return;
        event.preventDefault();
        open();
      }}
    >
      {content}
      <ChevronRight size={15} aria-hidden="true" />
    </Link>
  );
}

export function DocumentLibrary({
  legacy = false,
  tasks = false,
  userId,
  active,
  children,
}: {
  legacy?: boolean;
  tasks?: boolean;
  userId: string;
  active?: FileKey;
  children?: ReactNode;
}) {
  const [mobile, setMobile] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const transition = usePageTransition();
  const [creation, setCreation] = useState<Creation>();
  const [drafts, setDrafts] = useState(() => interruptedInputs(userId));
  const resume = useRef<string>(undefined);
  const opening = useRef<AbortController>(undefined);
  const contract = tasks ? taskListsPage : legacy ? sheetsPage : docsPage;
  const keys = legacy
    ? {
        search: "search",
        cursor: "offset",
        id: "workbookId",
        document: "documentTemplate",
        spreadsheet: "template",
      }
    : { search: "q", cursor: "page", id: "fileId", document: "template", spreadsheet: "sheetTemplate" };
  const first = legacy ? 0 : 1;
  const visit = useDocsVisit();
  const connection = useOfficeConnection();
  const refresh = useRef<() => void>(undefined);
  const [results, setResults] = useState<{ path: string; data?: Files; error?: string }>();
  const [initial] = useState(() => {
    const params = readParams(contract.views.main, new URLSearchParams(active ? "" : location.search));
    return Object.fromEntries(
      [keys.search, keys.cursor, "scope", "kind", "folderId"].map((name) => [name, params[name]]),
    );
  });
  const operation = useRef<{ payload: string; key: ReturnType<typeof crypto.randomUUID> } | null>(null);
  const mounted = useRef(true);
  let loaded: Files | undefined;
  function enter(kind: Kind, id: string, created = false) {
    if (!mounted.current) return;
    setMobile(false);
    if (active?.id === id && active.kind === kind) return;
    editor(kind).preload();
    const fileTicket = kind === "spreadsheet" ? spreadsheetRead.start(id, userId) : undefined;
    navigate(fileUrl(kind, id) + window.location.hash, { state: { created, fileTicket } });
  }
  function target(values: Record<string, unknown>) {
    const match = loaded?.items.filter((item) => item.id === values[keys.id]);
    if (match?.length !== 1) throw new Error("Select a file in the current results.");
    return match[0];
  }
  function create(kind: Kind) {
    return async (values: Record<string, unknown>, invocation?: unknown) => {
      const folderId = String(values.folderId) || undefined;
      if (kind === "taskList") {
        const list = (values.taskLists as unknown[])[0];
        const body = { folderId, title: String(values.title).trim() || undefined, list };
        const payload = JSON.stringify(body);
        if (operation.current?.payload !== payload) operation.current = { payload, key: crypto.randomUUID() };
        TaskEditor.preload();
        const result = await send<{ id: string }>("/api/task-lists", "POST", {
          ...body,
          mutationId: operation.current.key,
        });
        operation.current = null;
        enter(kind, result.id, true);
        return result;
      }
      const template = String(values[keys[kind]]);
      const defaultTitle =
        templates.find((t) => t.key === template)?.name ??
        (kind === "spreadsheet" ? "Untitled spreadsheet" : "Untitled document");
      const title = String(values.title).trim() || defaultTitle;
      if (!active && !invocation && kind === "document" && template === "blank") {
        const key = resume.current ?? crypto.randomUUID();
        resume.current = key;
        const cancel = new AbortController();
        opening.current = cancel;
        const draft = { key, title, cancel };
        setCreation(draft);
        try {
          DocumentScreen.preload();
          const saved = await write<Receipt>(
            "/api/docs",
            "POST",
            {
              title,
              text: "",
              template,
              folderId,
              operationId: key,
            },
            { signal: cancel.signal },
          );
          if (cancel.signal.aborted) return saved;
          const path = fileUrl(kind, saved.id);
          const [access, replica] = await Promise.all([
            transition.prepare(path, cancel.signal),
            readOpening(saved.id, userId, cancel.signal),
            DocumentScreen.ready(),
          ]);
          cancel.signal.throwIfAborted();
          if (replica.info.ownerId !== userId || replica.info.archived || replica.info.role !== "owner")
            throw new Error("This document is no longer editable.");
          setCreation({
            ...draft,
            ready: {
              path,
              enter(input) {
                const accessTicket = access();
                stageOpening(accessTicket, replica, input);
                navigate(path + window.location.hash, { state: { created: true, accessTicket } });
              },
            },
          });
          return saved;
        } catch (error) {
          if (!cancel.signal.aborted)
            setCreation({
              ...draft,
              error:
                error instanceof TypeError
                  ? "Couldn’t connect. Your draft is still here."
                  : errorMessage(error),
            });
          throw error;
        }
      }
      const payload = JSON.stringify([kind, title, template, values.text, folderId]);
      if (operation.current?.payload !== payload) operation.current = { payload, key: crypto.randomUUID() };
      const key = operation.current.key;
      editor(kind).preload();
      const saved =
        kind === "document"
          ? await write<Receipt>("/api/docs", "POST", {
              title,
              text: values.text,
              template,
              folderId,
              operationId: key,
            })
          : await createBook(title, templateData(template as Template), key, folderId);
      operation.current = null;
      enter(kind, saved.id, true);
      return saved;
    };
  }
  function choose(folderId: string) {
    setMobile(false);
    if (active) {
      navigate({
        pathname: legacy ? "/sheets" : "/docs",
        search: folderId ? "?folderId=" + folderId : "",
        hash: location.hash,
      });
    } else form.change({ folderId, [keys.search]: "", scope: "all", kind: "all", [keys.cursor]: first });
  }
  const form: FormController = usePageForm({
    page: contract,
    enabled: !active && !creation,
    options: () => ({ folders: destinations(loaded?.folders ?? []) }),
    view: "main",
    initial,
    loaded: () => {
      if (!loaded || !legacy) return loaded;
      const { more, ...data } = loaded;
      return { ...data, hasMore: more };
    },
    error: creation ? undefined : results?.error,
    preparePatch: (patch, current) =>
      [keys.search, "scope", "kind", "folderId"].some(
        (field) => field in patch && patch[field] !== current[field],
      )
        ? { [keys.cursor]: first, ...patch }
        : patch,
    actions: {
      ...filingActions(
        keys.id,
        () => refresh.current?.(),
        () => {
          if (!active) choose("");
        },
      ),
      [tasks ? "createDocument" : "createTaskList"]: create(tasks ? "document" : "taskList"),
      create: create(tasks ? "taskList" : legacy ? "spreadsheet" : "document"),
      [legacy ? "createDocument" : "createSpreadsheet"]: create(legacy ? "document" : "spreadsheet"),
      open: async (values) => {
        const { id, kind, archived } = target(values);
        if (archived) throw new Error("Restore the file before opening it.");
        enter(kind, id);
        return { id, kind };
      },
      restore: async (values) => {
        const { id, kind, archived, revision } = target(values);
        if (!archived) throw new Error("Select a file in your archive.");
        if (kind === "taskList") {
          const restored = await send<{ revision: number }>("/api/task-lists/" + id + "/changes", "POST", {
            mutationId: crypto.randomUUID(),
            expectedRevision: revision,
            command: { operation: "restore" },
          });
          enter(kind, id);
          return { id, revision: restored.revision };
        }
        const result =
          kind === "spreadsheet"
            ? await restoreBook(id, revision)
            : await write<Receipt>(documentPath(id), "PUT", { kind: "reopen", expectedRevision: revision });
        enter(kind, id);
        return result;
      },
    },
  });
  const fields = form.view.params.properties;
  const q = String(form.values[keys.search]);
  const cursor = Number(form.values[keys.cursor]);
  const page = legacy ? Math.floor(cursor / 50) + 1 : cursor;
  const offset = legacy ? cursor : (page - 1) * 50;
  const original = String(form.values.scope);
  const scope = original === "owned" ? "mine" : original === "trash" ? "archived" : original;
  const kind = String(form.values.kind);
  const folderId = active ? "" : String(form.values.folderId);
  const query = new URLSearchParams();
  if (folderId) query.set("folderId", folderId);
  if (q) query.set(keys.search, q);
  if (scope !== "all") query.set("scope", original);
  if (kind !== (tasks ? "taskList" : "all")) query.set("kind", kind);
  if (cursor !== first) query.set(keys.cursor, String(cursor));
  const search = query.toString();
  const path = libraryPath(q, scope, kind, offset) + (folderId ? "&folderId=" + folderId : "");
  const treePath = libraryPath(q, "all", "all", 0);
  const root = useOfficeResource<Files>(treePath === path ? null : treePath, userId, 350);
  loaded = results?.path === path ? results.data : undefined;
  const reloadSoon = () => {
    refresh.current?.();
    root.refresh();
  };
  useOfficeEvents("folders", reloadSoon);
  useOfficeEvents("docs", reloadSoon);
  useOfficeEvents("sheets", reloadSoon);
  useOfficeEvents("tasks", reloadSoon);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      opening.current?.abort();
    };
  }, []);
  useEffect(() => {
    if (!active && search !== window.location.search.slice(1))
      navigate({ pathname: location.pathname, search, hash: window.location.hash }, { replace: true });
  }, [search, navigate, location.pathname]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // A reconnect or write during a slow read must not abort that read and
    // restart the wait. Publish its result and reconcile the burst once.
    let running = false,
      queued = false;
    let timer: number | undefined;
    function schedule() {
      if (running) queued = true;
      else if (timer === undefined) timer = window.setTimeout(load, 360);
    }
    async function load() {
      timer = undefined;
      running = true;
      queued = false;
      try {
        const data = await ((!active ? visit?.take<Files>(path, signal) : undefined) ??
          request<Files>(path, { signal }));
        if (!signal.aborted) setResults({ path, data });
      } catch (error) {
        if (!signal.aborted) setResults({ path, error: errorMessage(error) });
      } finally {
        running = false;
        if (!signal.aborted && queued) schedule();
      }
    }
    // If the socket's initial sync came before the library module, an
    // embedded first read can predate that sync. Reconcile after paint.
    const catchUp = !active && visit?.hasEntry(path) && connection === "online";
    refresh.current = schedule;
    if (q) timer = window.setTimeout(load, 180);
    else {
      void load();
      if (catchUp) schedule();
    }
    return () => {
      refresh.current = undefined;
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, visit]);

  useEffect(() => {
    if (!active && results?.data) visit?.restoreFocus();
  }, [results?.data, visit]);
  const supported = results?.data?.creatable ?? [];
  const canDocument = supported.includes("document");
  const canSheet = supported.includes("spreadsheet");
  const available = templates.filter((t) => kind !== "taskList" && supported.includes(t.kind));
  function start(kind: Kind, template = "blank", text = "", target = folderId) {
    setMobile(false);
    if (kind === "taskList") {
      void form
        .run(tasks ? "create" : "createTaskList", { title: "", taskLists: [], folderId: target })
        .catch(() => {});
      return;
    }
    const action =
      kind === "document"
        ? legacy || tasks
          ? "createDocument"
          : "create"
        : legacy
          ? "create"
          : "createSpreadsheet";
    void form.run(action, { [keys[kind]]: template, title: "", text, folderId: target }).catch(() => {});
  }
  if (creation)
    return (
      <FirstPage
        userId={userId}
        creation={creation}
        text={String(form.values.text)}
        change={(text) => form.change({ text })}
        retry={() => start("document", "blank", String(form.values.text))}
        back={() => {
          creation.cancel.abort();
          resume.current = undefined;
          setDrafts(interruptedInputs(userId));
          setCreation(undefined);
          form.change({ text: "" });
          reloadSoon();
        }}
      />
    );
  const folders = loaded?.folders ?? [];
  const chain = ancestors(folders, folderId);
  const current = chain.at(-1);
  const subfolders =
    scope === "all" && !q && kind === "all" && page === 1
      ? folders.filter((f) => f.parentId === (folderId || null))
      : [];
  const treeData = treePath === path ? loaded : root.data;
  return (
    <div
      className="docs-app library-workspace"
      data-navigation={mobile}
      onKeyDown={(event) => {
        if (
          mobile &&
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !document.querySelector('[role="dialog"],[role="menu"]')
        )
          setMobile(false);
      }}
    >
      <LibraryTree
        data={treeData}
        error={treePath === path ? results?.error : root.error}
        active={active}
        choose={choose}
        form={form}
        folderId={folderId}
        searchField={keys.search}
        fileField={keys.id}
        start={(kind, target) => start(kind, "blank", "", target)}
        retry={reloadSoon}
        open={enter}
        mobile={mobile}
        toggle={() => setMobile((v) => !v)}
      />
      <div className="library-main">
        {active ? (
          children
        ) : (
          <div className="docs-app docs-library">
            <div className="docs-library-body">
              <div className="docs-library-heading">
                <div className="library-title">
                  {current && (
                    <nav aria-label="Folder path">
                      <Button variant="link" size="xs" onClick={() => choose("")}>
                        All files
                      </Button>
                      {chain.slice(0, -1).map((folder) => (
                        <span key={folder.id}>
                          <ChevronRight size={13} />
                          <Button size="xs" variant="link" onClick={() => choose(folder.id)}>
                            {folder.name}
                          </Button>
                        </span>
                      ))}
                    </nav>
                  )}
                  <h1 aria-label={current?.name ?? "Docs"}>
                    {current?.name ??
                      (q ? "Search results" : kind === "taskList" ? "Task lists" : "All files")}
                  </h1>
                </div>
                <div className="docs-create">
                  {form.pending && (
                    <span role="status" aria-label="Opening file">
                      <LoaderCircle size={16} className="animate-spin" />
                    </span>
                  )}
                  {canSheet && (
                    <ImportSpreadsheet
                      folderId={folderId || undefined}
                      disabled={form.pending}
                      onCreated={(id) => enter("spreadsheet", id, true)}
                    />
                  )}
                  {supported.includes("taskList") && (
                    <ImportTasks
                      form={form}
                      folderId={folderId}
                      action={tasks ? "create" : "createTaskList"}
                    />
                  )}
                  {canDocument && (
                    <Button
                      aria-label="New document"
                      disabled={form.pending}
                      onClick={() => start("document")}
                    >
                      <FileText />
                      <span className="docs-full">New document</span>
                      <span className="docs-short">Doc</span>
                    </Button>
                  )}
                  {canSheet && (
                    <Button
                      aria-label="New spreadsheet"
                      disabled={form.pending}
                      variant="outline"
                      onPointerEnter={Workbook.preload}
                      onFocus={Workbook.preload}
                      onClick={() => start("spreadsheet")}
                    >
                      <FileSpreadsheet />
                      <span className="docs-full">New spreadsheet</span>
                      <span className="docs-short">Sheet</span>
                    </Button>
                  )}
                  {supported.includes("taskList") && (
                    <Button
                      aria-label="New task list"
                      disabled={form.pending}
                      variant="outline"
                      onPointerEnter={TaskEditor.preload}
                      onFocus={TaskEditor.preload}
                      onClick={() => start("taskList")}
                    >
                      <ListChecks />
                      <span className="docs-full">New task list</span>
                      <span className="docs-short">Tasks</span>
                    </Button>
                  )}
                </div>
              </div>
              {canDocument &&
                drafts.map((recovery) => (
                  <div className="docs-alert" key={recovery.key}>
                    <span>Unsaved draft · {recovery.text.slice(0, 60)}</span>
                    <Button
                      size="sm"
                      disabled={form.pending}
                      onClick={() => {
                        resume.current = recovery.key;
                        start("document", "blank", recovery.text);
                      }}
                    >
                      Resume draft
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        forgetInput(userId, recovery.key);
                        setDrafts(interruptedInputs(userId));
                      }}
                    >
                      Discard draft
                    </Button>
                  </div>
                ))}
              {form.error && !results?.error && (
                <p className="docs-error" role="alert">
                  {form.error}
                </p>
              )}
              {available.length > 0 && (
                <div className="docs-templates" aria-label="Document templates">
                  {available.map(({ key, kind, name, Icon }) => (
                    <Button
                      key={key}
                      variant="outline"
                      className="docs-template"
                      data-kind={kind}
                      data-template={key}
                      onPointerEnter={kind === "document" ? DocumentScreen.preload : Workbook.preload}
                      disabled={form.pending}
                      onClick={() => start(kind, key)}
                    >
                      <span className="docs-template-label">
                        <Icon />
                        {name}
                      </span>
                    </Button>
                  ))}
                </div>
              )}
              {subfolders.length > 0 && (
                <div className="library-directories">
                  {subfolders.map((folder) => (
                    <Button
                      key={folder.id}
                      variant="outline"
                      title={folder.name}
                      onClick={() => choose(folder.id)}
                    >
                      <Folder />
                      <span>{folder.name}</span>
                      <ChevronRight />
                    </Button>
                  ))}
                </div>
              )}
              <div className="docs-filters">
                <SemanticControl
                  field={fields.scope}
                  value={original}
                  change={(scope) => form.change({ scope })}
                />
                <div className="docs-find">
                  <SemanticControl
                    field={fields.kind}
                    value={kind}
                    change={(kind) => form.change({ kind })}
                  />
                </div>
              </div>
              <section className="docs-rows" aria-label="Document list">
                {results?.error ? (
                  <div className="docs-empty" role="alert">
                    <p>{results.error}</p>
                    {folderId && (
                      <Button variant="link" onClick={() => choose("")}>
                        All files
                      </Button>
                    )}
                    <Button variant="outline" onClick={reloadSoon}>
                      Retry
                    </Button>
                  </div>
                ) : !loaded ? (
                  <div className="docs-empty" role="status">
                    Loading documents…
                  </div>
                ) : loaded.items.length ? (
                  <>
                    <div className="docs-row docs-labels" aria-hidden="true">
                      <span />
                      <span>Name</span>
                      <span className="docs-owner">Owner</span>
                      <span className="docs-role">Access</span>
                      <span>Last edited</span>
                    </div>
                    {loaded.items.map((item) => (
                      <DocumentRow
                        key={item.kind + item.id}
                        item={item}
                        open={() => enter(item.kind, item.id)}
                        hash={location.hash}
                        busy={form.pending}
                        restore={() => void form.run("restore", { [keys.id]: item.id }).catch(() => {})}
                      />
                    ))}
                  </>
                ) : (
                  <div className="docs-empty">
                    <FolderOpen size={28} strokeWidth={1.4} />
                    <strong>
                      {q
                        ? "No matching documents"
                        : scope === "shared"
                          ? "Nothing shared with you yet"
                          : scope === "archived"
                            ? "Your archive is empty"
                            : current
                              ? "No files in this folder"
                              : "No documents yet"}
                    </strong>
                    {q ? (
                      <Button variant="link" onClick={() => form.change({ [keys.search]: "" })}>
                        Clear search
                      </Button>
                    ) : (
                      scope !== "shared" &&
                      scope !== "archived" &&
                      available.length > 0 && <p>Create a file or choose a template above.</p>
                    )}
                  </div>
                )}
              </section>
              {(page > 1 || loaded?.more) && (
                <div className="docs-pages">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page === 1}
                    onClick={() =>
                      form.change({ [keys.cursor]: Math.max(first, cursor - (legacy ? 50 : 1)) })
                    }
                  >
                    <ArrowLeft />
                    Previous
                  </Button>
                  <span>Page {page}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!loaded?.more}
                    onClick={() => form.change({ [keys.cursor]: cursor + (legacy ? 50 : 1) })}
                  >
                    Next
                    <ArrowRight />
                  </Button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
