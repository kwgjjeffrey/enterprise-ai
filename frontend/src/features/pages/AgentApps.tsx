import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  Activity,
  ArrowLeft,
  Blocks,
  BookOpen,
  Check,
  Copy,
  ChevronRight,
  PanelsTopLeft,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
} from "lucide-react";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";
import { agentAppsPage } from "./schema";
import { WorkspaceSkeleton } from "@/components/workspace-skeleton";
import { Checkbox } from "@/components/omni/field-controls";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogHeader, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { useOfficeResource } from "@/lib/office-resource";
import { promptText } from "@/features/chat/prompt-document";
import { useChatDraft } from "@/features/chat/draft-context";
import { appPrompt, type ComponentName } from "./agent-prompts";
import { type Entry, type AppDetail, versionLabel } from "./agent-apps";
import { AppActions } from "./AppActions";
import "./agent-apps.css";

const options = [
  { key: "page", label: "Page", icon: PanelsTopLeft, help: "An interactive view for you and your agent." },
  { key: "skill", label: "Skill", icon: BookOpen, help: "Instructions and tools for your agent." },
  { key: "local", label: "Local data & jobs", icon: Activity, help: "Store records and run tasks on this device." },
] as const;
const allOptions = [
  ...options,
  { key: "daemon", label: "Legacy daemon", icon: Activity },
] as const;

function NewApp() {
  const draft = useChatDraft();
  const [open, setOpen] = useState(false),
    [parts, setParts] = useState<ComponentName[]>(["page"]),
    [description, setDescription] = useState(""),
    [copied, setCopied] = useState(""),
    [copyError, setCopyError] = useState(false);
  function prompt() {
    return appPrompt(
      window.location.origin,
      options.map((o) => o.key).filter((k) => parts.includes(k)),
      description,
    );
  }
  const text = promptText(prompt());
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(text);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }
  function build() {
    draft.insert(prompt());
    setOpen(false);
    setParts(["page"]);
    setDescription("");
  }
  return (
    <>
      <Button
        size="sm"
        onClick={() => {
          setCopied("");
          setCopyError(false);
          setOpen(true);
        }}
      >
        <Plus aria-hidden />
        New app
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="app-dialog app-new">
          <DialogHeader className="">
            <DialogTitle className="">New Agent App</DialogTitle>
            <DialogDescription className="">Choose one or more components.</DialogDescription>
          </DialogHeader>
          <div role="group" aria-label="App components">
            {options.map(({ key, label, icon: Icon, help }) => (
              <label key={key}>
                <span className="app-glyph" data-part={key}>
                  <Icon aria-hidden />
                </span>
                <span>
                  <strong>{label}</strong>
                  <small>{help}</small>
                </span>
                <Checkbox
                  aria-label={label}
                  checked={parts.includes(key)}
                  onChange={(checked) =>
                    setParts((prev) => (checked ? [...prev, key] : prev.filter((p) => p !== key)))
                  }
                />
              </label>
            ))}
          </div>
          <label htmlFor="new-app-description">What should it do?</label>
          <Textarea
            className=""
            id="new-app-description"
            placeholder="Describe the app you want to build…"
            value={description}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDescription(e.currentTarget.value)}
          />
          {copyError && (
            <Textarea
              readOnly
              aria-label="Build prompt"
              className=""
              value={text}
              onFocus={(e: React.FocusEvent<HTMLTextAreaElement>) => e.currentTarget.select()}
            />
          )}
          <div className="app-dialog-footer">
            <Button
              disabled={!parts.length}
              className="app-copy-prompt"
              variant="ghost"
              size="sm"
              title="Copy prompt for a local agent"
              aria-label={copied === text ? "Copied" : "Copy prompt"}
              onClick={copy}
            >
              {copied === text ? <Check /> : <Copy />}
              <span>{copied === text ? "Copied" : "Copy prompt"}</span>
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button disabled={!parts.length} size="sm" onClick={build}>
              <Sparkles />
              Build with agent
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AppDetailView({ id, userId }: { id: string; userId: string }) {
  const controls = usePageParams(agentAppsPage, "main");
  const { hash } = useLocation();
  const { data, error, refresh } = useOfficeResource<AppDetail>(
    "/api/agent-apps/detail?" + new URLSearchParams({ releaseId: id }),
    userId,
  );
  usePageObservation(
    agentAppsPage,
    "main",
    controls,
    data && {
      items: [
        {
          id,
          title: data.manifest.title,
          publisher: data.publisher,
          version: data.manifest.version,
          assetPath: data.assetPath ?? null,
          components: Object.keys(data.manifest.components),
        },
      ],
      total: 1,
    },
    error,
  );
  return (
    <section className="apps-content">
      <Link className="app-back" to={{ pathname: "/agent-apps", hash }}>
        <ArrowLeft size={15} />
        All apps
      </Link>
      {error ? (
        <p role="alert">
          {error}{" "}
          <Button variant="ghost" size="sm" onClick={refresh}>
            Retry
          </Button>
        </p>
      ) : !data ? (
        <WorkspaceSkeleton label="Opening app" variant="list" />
      ) : (
        <>
          <header className="app-summary">
            <div>
              <h1>{data.manifest.title}</h1>
              <p>
                {data.owned ? "Created by you" : "From " + data.publisher} ·{" "}
                {versionLabel(data.manifest.version)}
              </p>
            </div>
            <AppActions app={data} userId={userId} refresh={refresh} />
          </header>
          {allOptions.map(({ key, label, icon: Icon }) => {
            if (key === "page") return null;
            const part = data.manifest.components[key];
            return part ? (
              <article key={key} className="app-component">
                <span data-part={key} className="app-glyph">
                  <Icon aria-hidden />
                </span>
                <div>
                  <h2>
                    {label}{" "}
                    <small>
                      {part.name || part.platform || "Shared daemon"} · v{part.version}
                    </small>
                  </h2>
                  <pre>{part.preview}</pre>
                </div>
              </article>
            ) : null;
          })}
        </>
      )}
    </section>
  );
}

function Directory({ userId }: { userId: string }) {
  const { hash } = useLocation();
  const { data, error, refresh } = useOfficeResource<{ apps: Entry[] }>("/api/agent-apps", userId);
  const controls = usePageParams(agentAppsPage, "main");
  const { q: search, page } = controls.params as { q: string; page: number };
  const setSearch = (q: string) => controls.change({ q });
  const q = search.trim().toLocaleLowerCase();
  const filtered = data?.apps.filter((app) =>
    [app.title, app.name, app.publisher].some((text) => text.toLocaleLowerCase().includes(q)),
  );
  const apps = filtered?.slice((page - 1) * 40, page * 40);
  usePageObservation(
    agentAppsPage,
    "main",
    controls,
    apps && {
      items: apps.map((app) => ({
        id: app.id ?? null,
        title: app.title,
        publisher: app.publisher,
        version: app.version,
        assetPath: app.assetPath ?? null,
        components: allOptions.filter((o) => (o.key === "page" ? app.assetPath : app[o.key])).map((o) => o.key),
      })),
      total: filtered?.length,
    },
    error,
  );
  return (
    <section className="apps-content" aria-label="Agent Apps">
      <header className="apps-toolbar">
        <div className="apps-search">
          <Search aria-hidden size={16} />
          <Input
            type="search"
            maxLength={160}
            aria-label="Search apps"
            placeholder="Search apps"
            value={search}
            onChange={(e) => setSearch(e.currentTarget.value)}
          />
        </div>
        <Button size="icon-sm" variant="ghost" onClick={refresh} aria-label="Refresh apps" title="Refresh apps">
          <RefreshCw />
        </Button>
        <NewApp />
      </header>
      {error && (
        <p role="alert">
          {error}{" "}
          <Button size="sm" variant="ghost" onClick={refresh}>
            Retry
          </Button>
        </p>
      )}
      {!data && !error && <WorkspaceSkeleton label="Loading apps" variant="list" />}
      {apps &&
        (apps.length ? (
          <ul aria-label="Your apps">
            {apps.map((app) => {
              const parts = allOptions.filter((o) => (o.key === "page" ? app.assetPath : app[o.key]));
              const Icon = parts.length === 1 ? parts[0].icon : Blocks;
              const destination = app.assetPath
                ? { pathname: "/mf/" + app.assetPath, hash }
                : { pathname: "/agent-apps", search: "?app=" + app.id, hash };
              return (
                <li key={app.id || app.assetPath}>
                  <Link to={destination}>
                    <span className="app-glyph" data-part={parts.length === 1 ? parts[0].key : "app"}>
                      <Icon aria-hidden />
                    </span>
                    <div className="app-name">
                      <strong>{app.title}</strong>
                      <small>
                        {app.owned ? "Created by you" : "From " + app.publisher}
                        {versionLabel(app.version) && " · " + versionLabel(app.version)}
                      </small>
                    </div>
                    <div className="app-parts">
                      {parts.map(({ key, icon: Glyph, label }) => (
                        <span key={key} title={label}>
                          <Glyph size={14} aria-hidden />
                          <span>{label}</span>
                        </span>
                      ))}
                    </div>
                    <ChevronRight className="app-arrow" aria-hidden size={16} />
                  </Link>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="apps-empty">
            {q ? (
              <>
                <Search aria-hidden />
                <h2>No matching apps</h2>
                <Button size="sm" variant="outline" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              </>
            ) : (
              <>
                <Blocks aria-hidden />
                <h2>No apps yet</h2>
                <p>Create an app or give a shared installation instruction to your agent.</p>
              </>
            )}
          </div>
        ))}
      {filtered && (page > 1 || filtered.length > 40) && (
        <nav className="app-dialog-footer" aria-label="App pages">
          <Button
            variant="ghost"
            size="sm"
            disabled={page <= 1}
            onClick={() => controls.change({ page: page - 1 })}
          >
            Previous
          </Button>
          <span>{page}</span>
          <Button
            variant="ghost"
            size="sm"
            disabled={page * 40 >= filtered.length}
            onClick={() => controls.change({ page: page + 1 })}
          >
            Next
          </Button>
        </nav>
      )}
    </section>
  );
}

export function AgentApps({ userId }: { userId?: string }) {
  const id = new URLSearchParams(useLocation().search).get("app");
  if (!userId) return null;
  return id ? <AppDetailView key={id} id={id} userId={userId} /> : <Directory userId={userId} />;
}
