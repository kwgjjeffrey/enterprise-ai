import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  FileSpreadsheet,
  FolderOpen,
  LoaderCircle,
  Plus,
  RotateCcw,
  Search,
  Upload,
  X,
} from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useOfficeEvents } from "@/lib/office-events";
import { readParams } from "@/lib/pages/contract";
import { useViewNavigation } from "@/lib/pages/navigation";
import { usePageForm } from "@/lib/pages/use-form";
import { Calculation } from "./calculation";
import { matrix, parseDelimited } from "./delimited";
import { MAX_CELLS, message, type Books, type InitialTab, type Template } from "./model";
import { libraryFields, sheetsPage, workbookPage } from "./schema";
import { createBook, listBooks, restoreBook } from "./store";
import { templateData, templateTitles } from "./templates";
import "./sheets.css";

const Workbook = lazy(() => import("./Workbook"));
const modified = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const time = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

function Preview({ template }: { template: Template }) {
  return (
    <span className="sheet-preview" data-template={template} aria-hidden="true">
      <span className="sheet-mini">
        {template === "blank" ? (
          <Plus strokeWidth={1.6} />
        ) : (
          <>
            <b />
            <b />
            <b />
            <b />
            {Array.from({ length: 16 }, (_, i) => (
              <i key={i} />
            ))}
          </>
        )}
      </span>
    </span>
  );
}

async function importFile(file: File) {
  if (file.size > 8 * 1024 * 1024) throw new Error("Select a file up to 8 MiB.");
  const title =
    file.name
      .replace(/\.(xlsx|csv|tsv)$/i, "")
      .trim()
      .slice(0, 180) || "Imported workbook";
  if (/\.xlsx$/i.test(file.name)) {
    const worker = new Calculation();
    try {
      const tabs = await worker.run<InitialTab[]>({
        type: "import",
        bytes: new Uint8Array(await file.arrayBuffer()),
      });
      return { title, tabs };
    } finally {
      worker.stop();
    }
  }
  if (!/\.(csv|tsv)$/i.test(file.name)) throw new Error("Select an XLSX, CSV or TSV file.");
  const rows = parseDelimited(await file.text(), /\.csv$/i.test(file.name) ? "," : "\t", MAX_CELLS);
  return {
    title,
    tabs: [{ name: "Sheet1", cells: matrix(rows, { row: 1, col: 1 }, true).filter((c) => c.input) }],
  };
}

function Library() {
  const navigate = useNavigate();
  const location = useLocation();
  const open = useViewNavigation();
  const [initial] = useState(() => {
    const { search, scope, offset } = readParams(sheetsPage.views.main, new URLSearchParams(location.search));
    return { search, scope, offset };
  });
  const [query, setQuery] = useState<{ key: string; data?: Books; error?: string }>();
  const [reload, setReload] = useState(0);
  const [dialog, setDialog] = useState<"create" | "import" | null>(null);
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [importError, setImportError] = useState("");
  const trigger = useRef<HTMLButtonElement | null>(null);
  const eventTimer = useRef<number | undefined>(undefined);
  const operation = useRef<{ name: string; id: ReturnType<typeof crypto.randomUUID> } | null>(null);
  let loaded: Books | undefined;
  const form = usePageForm({
    page: sheetsPage,
    view: "main",
    initial,
    loaded: () => loaded,
    error: query?.error,
    preparePatch: (patch, current) =>
      "search" in patch || "scope" in patch ? patch : { offset: current.offset, ...patch },
    actions: {
      create: async (values) => {
        const template = values.template as Template;
        const title =
          String(values.title).trim() || (template === "blank" ? "Untitled spreadsheet" : templateTitles[template]);
        const key = JSON.stringify([title, template]);
        if (operation.current?.name !== key) operation.current = { name: key, id: crypto.randomUUID() };
        const result = await createBook(title, templateData(template), operation.current.id);
        operation.current = null;
        setDialog(null);
        open(workbookPage, "main", { id: result.id });
        return result;
      },
      restore: async (values) => {
        const item = loaded?.items.find((row) => row.id === values.workbookId && row.archived);
        if (!item) throw new Error("Select a workbook in your trash.");
        const result = await restoreBook(item.id, item.revision);
        open(workbookPage, "main", { id: result.id });
        return result;
      },
    },
  });
  const { search, scope, offset, title, template } = form.values as {
    search: string;
    scope: string;
    offset: number;
    title: string;
    template: Template;
  };
  const key = JSON.stringify([search, scope, offset]);
  loaded = query?.key === key ? query.data : undefined;
  useOfficeEvents("sheets", () => {
    eventTimer.current ??= window.setTimeout(() => {
      eventTimer.current = undefined;
      setReload((n) => n + 1);
    }, 300);
  });
  useEffect(() => () => clearTimeout(eventTimer.current), []);
  useEffect(() => {
    const params = new URLSearchParams();
    if (search) params.set("search", search);
    if (scope !== "all") params.set("scope", scope);
    if (offset) params.set("offset", String(offset));
    if (params.toString() !== window.location.search.slice(1))
      navigate(
        {
          pathname: "/sheets",
          hash: window.location.hash,
          search: params.toString(),
        },
        { replace: true },
      );
  }, [search, scope, offset, navigate]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        listBooks(search, scope, offset, controller.signal)
          .then((data) => {
            if (!controller.signal.aborted) setQuery({ key, data });
          })
          .catch((error) => {
            if (!controller.signal.aborted) setQuery({ key, error: message(error) });
          });
      },
      search ? 150 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, search, scope, offset, reload]);

  function create(button: HTMLButtonElement, template: Template) {
    trigger.current = button;
    form.change({ title: template === "blank" ? "" : templateTitles[template], template });
    setDialog("create");
  }
  async function upload() {
    if (!file || busy) return;
    setBusy(true);
    setImportError("");
    try {
      const { title, tabs } = await importFile(file);
      const name = "import:" + file.name + ":" + file.size + ":" + file.lastModified;
      if (operation.current?.name !== name) operation.current = { name, id: crypto.randomUUID() };
      const saved = await createBook(title, tabs, operation.current.id);
      operation.current = null;
      setDialog(null);
      open(workbookPage, "main", { id: saved.id });
    } catch (error) {
      setImportError(message(error));
    } finally {
      setBusy(false);
    }
  }
  function close() {
    if (busy || form.pending) return;
    setDialog(null);
    setFile(undefined);
    setImportError("");
    form.change({ title: "", template: "blank" });
  }
  const trash = scope === "trash";
  return (
    <section className="sheet-library" aria-label="Spreadsheet library">
      <div className="sheet-library-inner">
        <header className="sheet-library-header">
          <h1>Spreadsheets</h1>
          <div>
            <Button
              variant="outline"
              onClick={(e) => {
                trigger.current = e.currentTarget;
                setDialog("import");
              }}
            >
              <Upload />
              Import
            </Button>
            <Button onClick={(e) => create(e.currentTarget, "blank")}>
              <Plus />
              New spreadsheet
            </Button>
          </div>
        </header>
        <div className="sheet-templates" aria-label="Spreadsheet templates">
          {(Object.keys(templateTitles) as Template[]).map((item) => (
            <Button
              key={item}
              variant="outline"
              className="sheet-template"
              onClick={(e) => create(e.currentTarget, item)}
            >
              <Preview template={item} />
              <span className="sheet-template-title">
                <FileSpreadsheet />
                {templateTitles[item]}
              </span>
            </Button>
          ))}
        </div>
        <div className="sheet-filters">
          <SemanticControl field={libraryFields.scope} value={scope} change={(scope) => form.change({ scope })} />
          <div className="sheet-search">
            <Search size={15} aria-hidden="true" />
            <SemanticControl
              field={libraryFields.search}
              value={search}
              change={(search) => form.change({ search })}
            />
            {search && (
              <Button
                aria-label="Clear search"
                size="icon-xs"
                variant="ghost"
                onClick={() => form.change({ search: "" })}
              >
                <X />
              </Button>
            )}
          </div>
        </div>
        {!dialog && form.error && !query?.error && (
          <p className="sheet-error" role="alert">
            {form.error}
          </p>
        )}
        <section className="sheet-file-list" aria-label="Workbooks">
          {query?.error ? (
            <div className="sheet-empty" role="alert">
              {query.error}
              <Button
                variant="outline"
                onClick={() => {
                  setQuery(undefined);
                  setReload((n) => n + 1);
                }}
              >
                Retry
              </Button>
            </div>
          ) : !loaded ? (
            <div className="sheet-empty" role="status">
              Loading spreadsheets…
            </div>
          ) : loaded.items.length ? (
            <>
              <div className="sheet-file sheet-labels" aria-hidden="true">
                <span />
                <span>Name</span>
                <span className="sheet-owner">Owner</span>
                <span className="sheet-access">Access</span>
                <span>Last edited</span>
                <span />
              </div>
              {loaded.items.map((row) => {
                const date = new Date(row.updatedAt);
                const body = (
                  <>
                    <span className="sheet-file-icon">
                      <FileSpreadsheet size={19} />
                    </span>
                    <span className="sheet-file-title">{row.title}</span>
                    <span className="sheet-owner">{row.ownerName}</span>
                    <span className="sheet-access">
                      {row.role === "owner" ? "Owner" : row.role === "editor" ? "Can edit" : "Can view"}
                    </span>
                    <time dateTime={date.toISOString()} title={date.toLocaleString()}>
                      {(date.toDateString() === new Date().toDateString() ? time : modified).format(date)}
                    </time>
                  </>
                );
                return trash ? (
                  <div className="sheet-file sheet-trashed" key={row.id}>
                    {body}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={form.pending}
                      onClick={() => {
                        void form.run("restore", { workbookId: row.id }).catch(() => {});
                      }}
                    >
                      <RotateCcw />
                      Restore
                    </Button>
                  </div>
                ) : (
                  <Link
                    key={row.id}
                    className="sheet-file"
                    to={{ pathname: "/sheets/" + row.id, hash: location.hash }}
                  >
                    {body}
                    <ChevronRight size={14} aria-hidden="true" />
                  </Link>
                );
              })}
            </>
          ) : (
            <div className="sheet-empty">
              <FolderOpen size={29} strokeWidth={1.4} />
              <strong>
                {search
                  ? "No matching spreadsheets"
                  : trash
                    ? "Your trash is empty"
                    : scope === "shared"
                      ? "Nothing shared with you yet"
                      : "No spreadsheets yet"}
              </strong>
              {search ? (
                <Button variant="link" onClick={() => form.change({ search: "" })}>
                  Clear search
                </Button>
              ) : (
                !trash && scope !== "shared" && <p>Choose a template or import an existing workbook.</p>
              )}
            </div>
          )}
        </section>
        {(offset > 0 || loaded?.hasMore) && (
          <div className="sheet-pages">
            <Button
              size="sm"
              variant="outline"
              disabled={!offset}
              onClick={() => form.change({ offset: Math.max(0, offset - 50) })}
            >
              <ArrowLeft />
              Previous
            </Button>
            Page {Math.floor(offset / 50) + 1}
            <Button
              size="sm"
              variant="outline"
              disabled={!loaded?.hasMore}
              onClick={() => form.change({ offset: offset + 50 })}
            >
              Next
              <ArrowRight />
            </Button>
          </div>
        )}
      </div>
      <Dialog
        open={!!dialog}
        onOpenChange={(open: boolean) => {
          if (!open) close();
        }}
      >
        <DialogContent className="sheet-dialog" finalFocus={trigger}>
          <DialogHeader className="pr-6">
            <DialogTitle className="font-semibold">
              {dialog === "import" ? "Import spreadsheet" : "New spreadsheet"}
            </DialogTitle>
            <DialogDescription className="sheet-description">
              {dialog === "import"
                ? "Choose an XLSX, CSV or TSV up to 8 MiB. Values, formulas and basic formatting import into a new workbook. Charts and merged layouts are not imported."
                : "Only you can open this workbook until you share it."}
            </DialogDescription>
          </DialogHeader>
          {dialog === "import" ? (
            <Input
              type="file"
              aria-label="Choose spreadsheet"
              accept=".xlsx,.csv,.tsv"
              disabled={busy}
              onChange={(event) => {
                setFile(event.target.files?.[0]);
                setImportError("");
              }}
            />
          ) : (
            <form
              id="new-sheet-form"
              className="sheet-fields"
              onSubmit={(event) => {
                event.preventDefault();
                form.invoke("create");
              }}
            >
              <label htmlFor="new-workbook-title">Workbook title</label>
              <SemanticControl
                id="new-workbook-title"
                field={libraryFields.title}
                value={title}
                autoFocus
                disabled={form.pending}
                change={(title) => form.change({ title })}
              />
              <label htmlFor="new-workbook-template">Template</label>
              <SemanticControl
                id="new-workbook-template"
                field={libraryFields.template}
                value={template}
                disabled={form.pending}
                change={(template) => form.change({ template })}
              />
            </form>
          )}
          {(importError || form.error) && (
            <p role="alert" className="sheet-error">
              {importError || form.error}
            </p>
          )}
          <DialogFooter className="sheet-dialog-footer">
            <Button variant="outline" onClick={close} disabled={busy || form.pending}>
              Cancel
            </Button>
            {dialog === "import" ? (
              <Button disabled={busy || !file} onClick={() => void upload()}>
                {busy && <LoaderCircle className="animate-spin" />}Import
              </Button>
            ) : (
              <Button type="submit" form="new-sheet-form" disabled={form.pending}>
                Create
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

export function Sheets({ userId }: { userId?: string }) {
  const { id } = useParams();
  if (!userId) return <div className="sheet-empty">Sign in to open Sheets.</div>;
  if (id && !new RegExp(libraryFields.workbookId.pattern!).test(id))
    return (
      <div role="alert" className="sheet-empty">
        Invalid spreadsheet link.
        <Link className="underline" to="/sheets">
          All spreadsheets
        </Link>
      </div>
    );
  return id ? (
    <Suspense
      fallback={
        <div role="status" className="sheet-empty">
          Opening spreadsheet…
        </div>
      }
    >
      <Workbook key={id + userId} id={id} userId={userId} />
    </Suspense>
  ) : (
    <Library />
  );
}
