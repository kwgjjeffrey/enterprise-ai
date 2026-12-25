import { DocumentScreen, Workbook } from "@/screens";
import { useEffect, useRef, useState } from "react";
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
  Search,
  X,
  RotateCcw,
  LoaderCircle,
} from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { request } from "@/lib/api";
import { useOfficeEvents } from "@/lib/office-events";
import { readParams } from "@/lib/pages/contract";
import { usePageForm } from "@/lib/pages/use-form";
import { pageUrl } from "@/lib/pages/navigation";
import { sheetsPage, workbookPage } from "../sheets/schema";
import { createBook, restoreBook } from "../sheets/store";
import { templateData, templateTitles } from "../sheets/templates";
import { ImportSpreadsheet } from "../sheets/Import";
import type { Template } from "../sheets/model";
import { docPage, docsPage } from "./schema";
import { documentPath, errorMessage, write, type Item, type Receipt, type Result } from "./network";
import "./docs.css";

type Kind = "document" | "spreadsheet";
type LibraryItem = Item & { kind: Kind; cellCount: number; updatedBy: string };
type Files = Result<LibraryItem> & { types: Kind[]; creatable: Kind[] };
const templates = [
  { key: "meeting", kind: "document", name: "Meeting notes", Icon: NotebookPen },
  { key: "brief", kind: "document", name: "Project brief", Icon: ListChecks },
  { key: "budget", kind: "spreadsheet", name: templateTitles.budget, Icon: ChartColumn },
  { key: "tracker", kind: "spreadsheet", name: templateTitles.tracker, Icon: TableProperties },
  { key: "pipeline", kind: "spreadsheet", name: templateTitles.pipeline, Icon: Users },
] as const;
function fileUrl(kind: Kind, id: string) {
  return pageUrl(kind === "document" ? docPage : workbookPage, "main", { id });
}
const modified = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const today = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

function DocumentRow({
  item,
  hash,
  restore,
  busy,
}: {
  item: LibraryItem;
  hash: string;
  restore: () => void;
  busy: boolean;
}) {
  const date = new Date(item.updatedAt);
  const sheet = item.kind === "spreadsheet";
  const Icon = sheet ? FileSpreadsheet : FileText;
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
    <Link to={{ pathname: fileUrl(item.kind, item.id), hash }} className="docs-row">
      {content}
      <ChevronRight size={15} aria-hidden="true" />
    </Link>
  );
}

export function DocumentLibrary({ legacy = false }: { legacy?: boolean }) {
  const location = useLocation();
  const navigate = useNavigate();
  const contract = legacy ? sheetsPage : docsPage;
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
  const [reload, setReload] = useState(0);
  const [results, setResults] = useState<{ path: string; data?: Files; error?: string }>();
  const [initial] = useState(() => {
    const params = readParams(contract.views.main, new URLSearchParams(location.search));
    return Object.fromEntries(
      [keys.search, keys.cursor, "scope", "kind"].map((name) => [name, params[name]]),
    );
  });
  const operation = useRef<{ payload: string; key: ReturnType<typeof crypto.randomUUID> } | null>(null);
  const throttled = useRef<number | undefined>(undefined);
  const mounted = useRef(true);
  let loaded: Files | undefined;
  function enter(kind: Kind, id: string, created = false) {
    if (mounted.current) navigate(fileUrl(kind, id) + window.location.hash, { state: { created } });
  }
  function target(values: Record<string, unknown>) {
    const match = loaded?.items.filter((item) => item.id === values[keys.id]);
    if (match?.length !== 1) throw new Error("Select a file in the current results.");
    return match[0];
  }
  function create(kind: Kind) {
    return async (values: Record<string, unknown>) => {
      const template = String(values[keys[kind]]);
      const defaultTitle =
        templates.find((t) => t.key === template)?.name ??
        (kind === "spreadsheet" ? "Untitled spreadsheet" : "Untitled document");
      const title = String(values.title).trim() || defaultTitle;
      const payload = JSON.stringify([kind, title, template, values.text]);
      if (operation.current?.payload !== payload) operation.current = { payload, key: crypto.randomUUID() };
      const key = operation.current.key;
      (kind === "document" ? DocumentScreen : Workbook).preload();
      const saved =
        kind === "document"
          ? await write<Receipt>("/api/docs", "POST", {
              title,
              text: values.text,
              template,
              operationId: key,
            })
          : await createBook(title, templateData(template as Template), key);
      operation.current = null;
      enter(kind, saved.id, true);
      return saved;
    };
  }
  const form = usePageForm({
    page: contract,
    view: "main",
    initial,
    loaded: () => {
      if (!loaded || !legacy) return loaded;
      const { more, ...data } = loaded;
      return { ...data, hasMore: more };
    },
    error: results?.error,
    preparePatch: (patch, current) =>
      [keys.search, "scope", "kind"].some((field) => field in patch && patch[field] !== current[field])
        ? { [keys.cursor]: first, ...patch }
        : patch,
    actions: {
      create: create(legacy ? "spreadsheet" : "document"),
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
  const query = new URLSearchParams();
  if (q) query.set(keys.search, q);
  if (scope !== "all") query.set("scope", original);
  if (kind !== "all") query.set("kind", kind);
  if (cursor !== first) query.set(keys.cursor, String(cursor));
  const search = query.toString();
  const path = "/api/workspace/files?" + new URLSearchParams({ q, scope, kind, offset: String(offset) });
  loaded = results?.path === path ? results.data : undefined;
  function reloadSoon() {
    if (throttled.current === undefined) {
      throttled.current = window.setTimeout(() => {
        throttled.current = undefined;
        setReload((n) => n + 1);
      }, 360);
    }
  }
  useOfficeEvents("docs", reloadSoon);
  useOfficeEvents("sheets", reloadSoon);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(throttled.current);
    };
  }, []);
  useEffect(() => {
    if (search !== window.location.search.slice(1))
      navigate({ pathname: location.pathname, search, hash: window.location.hash }, { replace: true });
  }, [search, navigate, location.pathname]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        void request<Files>(path, { signal: controller.signal })
          .then((data) => {
            if (!controller.signal.aborted) setResults({ path, data });
          })
          .catch((error) => {
            if (!controller.signal.aborted) setResults({ path, error: errorMessage(error) });
          });
      },
      q ? 180 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [path, reload]);

  const supported = results?.data?.creatable ?? [];
  const canDocument = supported.includes("document");
  const canSheet = supported.includes("spreadsheet");
  const available = templates.filter((t) => supported.includes(t.kind));
  function start(kind: Kind, template = "blank") {
    const action =
      kind === "document" ? (legacy ? "createDocument" : "create") : legacy ? "create" : "createSpreadsheet";
    void form.run(action, { [keys[kind]]: template, title: "", text: "" }).catch(() => {});
  }
  return (
    <div className="docs-app docs-library">
      <div className="docs-library-body">
        <div className="docs-library-heading">
          <h1>Docs</h1>
          <div className="docs-create">
            {form.pending && (
              <span role="status" aria-label="Opening file">
                <LoaderCircle size={16} className="animate-spin" />
              </span>
            )}
            {canSheet && (
              <ImportSpreadsheet disabled={form.pending} onCreated={(id) => enter("spreadsheet", id, true)} />
            )}
            {canDocument && (
              <Button disabled={form.pending} onClick={() => start("document")}>
                <FileText />
                New document
              </Button>
            )}
            {canSheet && (
              <Button disabled={form.pending} variant="outline" onClick={() => start("spreadsheet")}>
                <FileSpreadsheet />
                New spreadsheet
              </Button>
            )}
          </div>
        </div>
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
                disabled={form.pending}
                onClick={() => start(kind, key)}
              >
                <span className="docs-preview" aria-hidden="true">
                  <span className="docs-preview-paper">
                    {kind === "document" ? (
                      <>
                        <b />
                        <i />
                        <i />
                        <i />
                        <b />
                        <i />
                      </>
                    ) : (
                      <span className="docs-preview-table" />
                    )}
                  </span>
                </span>
                <span className="docs-template-label">
                  <Icon />
                  {name}
                </span>
              </Button>
            ))}
          </div>
        )}
        <div className="docs-filters">
          <SemanticControl field={fields.scope} value={original} change={(scope) => form.change({ scope })} />
          <div className="docs-find">
            <SemanticControl field={fields.kind} value={kind} change={(kind) => form.change({ kind })} />
            <div className="docs-search">
              <Search aria-hidden="true" size={16} />
              <SemanticControl
                field={fields[keys.search]}
                value={q}
                change={(q) => form.change({ [keys.search]: q })}
              />
              {!q && <span aria-hidden="true">Search documents</span>}
              {q && (
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Clear search"
                  onClick={() => form.change({ [keys.search]: "" })}
                >
                  <X />
                </Button>
              )}
            </div>
          </div>
        </div>
        <section className="docs-rows" aria-label="Document list">
          {results?.error ? (
            <div className="docs-empty" role="alert">
              <p>{results.error}</p>
              <Button variant="outline" onClick={() => setReload((n) => n + 1)}>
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
              onClick={() => form.change({ [keys.cursor]: Math.max(first, cursor - (legacy ? 50 : 1)) })}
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
  );
}
