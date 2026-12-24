import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  FilePlus2,
  FileText,
  FolderOpen,
  ListChecks,
  NotebookPen,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { request } from "@/lib/api";
import { useOfficeEvents } from "@/lib/office-events";
import { readParams } from "@/lib/pages/contract";
import { usePageForm } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import { docPage, docsPage } from "./schema";
import { errorMessage, write, type Item, type Receipt, type Result } from "./network";
import "./docs.css";

const DocumentScreen = lazy(() => import("./Document"));
const templates = [
  { key: "blank", name: "Blank document", title: "", Icon: FilePlus2 },
  { key: "meeting", name: "Meeting notes", title: "Meeting notes", Icon: NotebookPen },
  { key: "brief", name: "Project brief", title: "Project brief", Icon: ListChecks },
] as const;
const modified = new Intl.DateTimeFormat("en", { month: "short", day: "numeric", year: "numeric" });
const today = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });

function DocumentRow({ item, hash }: { item: Item; hash: string }) {
  const date = new Date(item.updatedAt);
  const Icon = item.archived ? Archive : item.role === "owner" ? FileText : Users;
  return (
    <Link to={{ pathname: "/docs/" + item.id, hash }} className="docs-row">
      <span className="docs-glyph">
        <Icon size={19} />
      </span>
      <span className="docs-summary">
        <strong>{item.title}</strong>
        <span>{item.excerpt || "Empty document"}</span>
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
      <ChevronRight size={15} aria-hidden="true" />
    </Link>
  );
}

function Library() {
  const location = useLocation();
  const navigate = useNavigate();
  const openPage = useViewNavigation();
  const [creating, setCreating] = useState(false);
  const [reload, setReload] = useState(0);
  const [results, setResults] = useState<{ path: string; data?: Result<Item>; error?: string }>();
  const [initial] = useState(() => {
    const { q, scope, page } = readParams(docsPage.views.main, new URLSearchParams(location.search));
    return { q, scope, page };
  });
  const trigger = useRef<HTMLButtonElement>(null);
  const operation = useRef<{ payload: string; key: string } | undefined>(undefined);
  const throttled = useRef<number | undefined>(undefined);
  let loaded: Result<Item> | undefined;
  const form = usePageForm({
    page: docsPage,
    view: "main",
    initial,
    loaded: () => loaded,
    error: results?.error,
    preparePatch: (patch, current) => {
      const changed = ["q", "scope"].some((field) => field in patch && patch[field] !== current[field]);
      return changed ? { page: 1, ...patch } : patch;
    },
    actions: {
      create: async (values) => {
        const title = String(values.title).trim();
        if (!title) throw new Error("Enter a document title.");
        const fields = { title, text: values.text, template: values.template };
        const payload = JSON.stringify(fields);
        if (operation.current?.payload !== payload) operation.current = { payload, key: crypto.randomUUID() };
        const saved = await write<Receipt>("/api/docs", "POST", { ...fields, operationId: operation.current.key });
        operation.current = undefined;
        setCreating(false);
        openPage(docPage, "main", { id: saved.id });
        return saved;
      },
    },
  });
  const fields = form.view.params.properties;
  const { q, scope, page } = form.values as { q: string; scope: string; page: number };
  const query = new URLSearchParams();
  if (q) query.set("q", q);
  if (scope !== "all") query.set("scope", scope);
  if (page !== 1) query.set("page", String(page));
  const search = query.toString();
  const path = "/api/docs?" + new URLSearchParams({ q, scope, offset: String((page - 1) * 50) });
  loaded = results?.path === path ? results.data : undefined;
  useOfficeEvents("docs", () => {
    if (throttled.current === undefined) {
      throttled.current = window.setTimeout(() => {
        throttled.current = undefined;
        setReload((n) => n + 1);
      }, 450);
    }
  });
  useEffect(() => () => window.clearTimeout(throttled.current), []);
  useEffect(() => {
    if (search !== window.location.search.slice(1)) {
      navigate({ pathname: "/docs", search, hash: window.location.hash }, { replace: true });
    }
  }, [search, navigate]);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        void request<Result<Item>>(path, { signal: controller.signal })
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
  function create(button: HTMLButtonElement, template: (typeof templates)[number]) {
    trigger.current = button;
    form.change({ title: template.title, text: "", template: template.key });
    setCreating(true);
  }
  function close(open: boolean) {
    if (form.pending) return;
    setCreating(open);
    if (!open) form.change({ title: "", text: "", template: "blank" });
  }
  return (
    <div className="docs-app docs-library">
      <div className="docs-library-body">
        <div className="docs-library-heading">
          <h1>Documents</h1>
          <Button onClick={(e) => create(e.currentTarget, templates[0])}>
            <Plus />
            New document
          </Button>
        </div>
        <div className="docs-templates" aria-label="Document templates">
          {templates.map((template) => (
            <Button
              key={template.key}
              variant="outline"
              className="docs-template"
              data-template={template.key}
              onClick={(e) => create(e.currentTarget, template)}
            >
              <span className="docs-preview" aria-hidden="true">
                <span className="docs-preview-paper">
                  {template.key === "blank" ? (
                    <Plus />
                  ) : (
                    <>
                      <b />
                      <i />
                      <i />
                      <i />
                      <b />
                      <i />
                    </>
                  )}
                </span>
              </span>
              <span className="docs-template-label">
                <template.Icon />
                {template.name}
              </span>
            </Button>
          ))}
        </div>
        <div className="docs-filters">
          <SemanticControl field={fields.scope} value={scope} change={(scope) => form.change({ scope })} />
          <div className="docs-search">
            <Search aria-hidden="true" size={16} />
            <SemanticControl field={fields.q} value={q} change={(q) => form.change({ q })} />
            {!q && <span aria-hidden="true">Search documents</span>}
            {q && (
              <Button
                size="icon-xs"
                variant="ghost"
                aria-label="Clear search"
                onClick={() => form.change({ q: "" })}
              >
                <X />
              </Button>
            )}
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
                <DocumentRow key={item.id} item={item} hash={location.hash} />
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
                <Button variant="link" onClick={() => form.change({ q: "" })}>
                  Clear search
                </Button>
              ) : (
                scope !== "shared" &&
                scope !== "archived" && <p>Start with a blank page or choose a template above.</p>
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
              onClick={() => form.change({ page: page - 1 })}
            >
              <ArrowLeft />
              Previous
            </Button>
            <span>Page {page}</span>
            <Button
              variant="outline"
              size="sm"
              disabled={!loaded?.more}
              onClick={() => form.change({ page: page + 1 })}
            >
              Next
              <ArrowRight />
            </Button>
          </div>
        )}
      </div>
      <Dialog open={creating} onOpenChange={close}>
        <DialogContent className="docs-dialog" finalFocus={trigger}>
          <DialogHeader className="">
            <DialogTitle className="">New document</DialogTitle>
            <DialogDescription className="">Only you can open this document until you share it.</DialogDescription>
          </DialogHeader>
          <form
            className="docs-form"
            onSubmit={(e) => {
              e.preventDefault();
              form.invoke("create");
            }}
          >
            <label>
              Document title
              <SemanticControl
                field={fields.title}
                value={form.values.title}
                required
                autoFocus
                disabled={form.pending}
                change={(title) => form.change({ title })}
              />
            </label>
            <label>
              Template
              <SemanticControl
                required
                field={fields.template}
                value={form.values.template}
                disabled={form.pending}
                change={(template) => form.change({ template })}
              />
            </label>
            <label>
              Initial text <small>Optional</small>
              <SemanticControl
                field={fields.text}
                value={form.values.text}
                disabled={form.pending}
                change={(text) => form.change({ text })}
              />
            </label>
            {form.error && (
              <p role="alert" className="docs-error">
                {form.error}
              </p>
            )}
            <div className="docs-actions">
              <Button type="button" variant="ghost" disabled={form.pending} onClick={() => close(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.pending || !String(form.values.title).trim()}>
                {form.pending ? "Creating…" : "Create document"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function Docs({ userId }: { userId?: string }) {
  const { id } = useParams();
  if (!userId) return <p className="docs-empty">Sign in to open Docs.</p>;
  if (!id) return <Library />;
  return (
    <Suspense
      fallback={
        <p className="docs-empty" role="status">
          Opening document…
        </p>
      }
    >
      <DocumentScreen key={userId + "/" + id} id={id} userId={userId} />
    </Suspense>
  );
}
