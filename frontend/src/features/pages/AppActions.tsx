import { useEffect, useState } from "react";
import { Activity, BookOpen, Check, Copy, RefreshCw, Share2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { send } from "@/lib/api";
import { PageAgentActions } from "./PageAgentActions";
import {
  type AppDetail,
  type LocalComponent,
  type LocalView,
  type Preview,
  localPreview,
  versionLabel,
} from "./agent-apps";
import "./agent-apps.css";

const labels = { skill: "Skill", local: "Local data & jobs", daemon: "Legacy daemon" };
const icons = { skill: BookOpen, local: Activity, daemon: Activity };
function LocalPreview({
  userId,
  id,
  component,
  view,
}: {
  userId: string;
  id: string;
  component: LocalComponent;
  view: LocalView;
}) {
  const [result, setResult] = useState<Preview>(),
    [attempt, setAttempt] = useState(0);
  useEffect(() => localPreview(userId, id, component, view, setResult), [userId, id, component, view, attempt]);
  const status: Record<Preview["state"], string> = {
    running: "Running",
    stopped: "Stopped",
    unreachable: "Status unavailable",
    installed: "Installed",
    source: "Development source",
    missing: view === "source" ? "No development project on this device." : "Not installed on this device.",
    offline: "Local preview needs a connected, compatible workspace agent.",
    unavailable: "Could not verify the local files.",
  };
  return (
    <div className="app-preview-local">
      <div className="app-preview-line">
        <span role="status" data-local-state={result?.state}>
          {result ? status[result.state] : "Checking this device…"}
          {result?.version && " · v" + result.version}
          {result?.scheduled !== undefined && (result.scheduled ? " · Schedule on" : " · Schedule off")}
          {result?.pid && " · PID " + result.pid}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          title="Refresh status"
          aria-label="Refresh status"
          disabled={!result}
          onClick={() => {
            setResult(undefined);
            setAttempt(attempt + 1);
          }}
        >
          <RefreshCw />
        </Button>
      </div>
      {result?.sameRelease === false && <p>A different release is active on this device.</p>}
      {result?.path && <code className="app-local-path">{result.path}</code>}
      {result?.preview && <pre>{result.preview}</pre>}
    </div>
  );
}

function PreviewDialog({
  app,
  component,
  userId,
}: {
  app: AppDetail;
  component: LocalComponent;
  userId: string;
}) {
  const part = app.manifest.components[component]!;
  const Icon = icons[component];
  return (
    <>
      <DialogHeader className="">
        <DialogTitle className="">
          <Icon aria-hidden /> {labels[component]}
        </DialogTitle>
        <DialogDescription className="">
          {app.manifest.title} · {app.publisher}
        </DialogDescription>
      </DialogHeader>
      <Tabs defaultValue="package">
        <TabsList aria-label="Component preview">
          <TabsTrigger value="package">Package</TabsTrigger>
          <TabsTrigger value="installed">On this device</TabsTrigger>
          <TabsTrigger value="source">Source</TabsTrigger>
        </TabsList>
        <TabsContent value="package">
          <div className="app-preview-line">
            <span>
              {part.name || part.platform || "Shared daemon"} · v{part.version}
            </span>
            <span>{Math.ceil(part.size / 1024).toLocaleString()} KiB</span>
          </div>
          <pre>{part.preview}</pre>
          <details>
            <summary>Package checksum</summary>
            <code>SHA-256 · {part.sha256}</code>
          </details>
        </TabsContent>
        {(["installed", "source"] as const).map((view) => (
          <TabsContent key={view} value={view}>
            <LocalPreview userId={userId} id={app.id!} component={component} view={view} />
          </TabsContent>
        ))}
      </Tabs>
    </>
  );
}

function ShareDialog({ app, onChanged }: { app: AppDetail; onChanged: () => void }) {
  const [share, setShare] = useState<{ id: string; instruction?: string; shared: boolean }>({
    id: app.id ?? "",
    shared: app.shared,
  });
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false);
  async function issue() {
    setBusy(true);
    setError("");
    setCopied(false);
    try {
      const target = app.assetPath
        ? { assetPath: app.assetPath, buildId: app.manifest.components.page!.buildId }
        : { releaseId: app.id };
      setShare(await send("/api/agent-apps/share", "POST", target));
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create the installation instruction.");
    } finally {
      setBusy(false);
    }
  }
  async function revoke() {
    setBusy(true);
    setError("");
    try {
      await send("/api/agent-apps/revoke", "POST", { releaseId: share.id });
      setShare({ id: share.id, shared: false });
      setCopied(false);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke access.");
    } finally {
      setBusy(false);
    }
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(share.instruction!);
      setCopied(true);
      setError("");
    } catch {
      setError("Select and copy the instruction below.");
    }
  }
  return (
    <>
      <DialogHeader className="">
        <DialogTitle className="">
          <Share2 aria-hidden />
          Share {app.manifest.title}
        </DialogTitle>
        <DialogDescription className="">
          Anyone with the instruction and a workspace account can install this version with their own
          permissions.
        </DialogDescription>
      </DialogHeader>
      <div className="app-share-parts">
        {Object.entries(app.manifest.components).map(([key, p]) => (
          <span key={key}>
            {key === "page" ? "Page" : labels[key as LocalComponent]} {versionLabel(p.version)}
          </span>
        ))}
      </div>
      {share.instruction ? (
        <>
          <label htmlFor="app-instruction">Give this instruction to the recipient’s agent</label>
          <Textarea
            className=""
            id="app-instruction"
            readOnly
            value={share.instruction}
            onFocus={(e: React.FocusEvent<HTMLTextAreaElement>) => e.currentTarget.select()}
          />
        </>
      ) : (
        <p>
          {app.manifest.components.daemon
            ? "This version has a legacy daemon. Publish a version with local data and jobs to share it."
            : app.manifest.components.local
              ? "Shares the database schema, queries and job definitions. Your records stay on this device. Recipients use their own shared daemon with schedules off."
              : "Private data, credentials and your project directory stay with you."}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="app-dialog-footer">
        {share.shared && (
          <Button disabled={busy} variant="ghost" className="app-revoke" size="sm" onClick={revoke}>
            Revoke all instructions
          </Button>
        )}
        {share.instruction ? (
          <Button disabled={busy} size="sm" onClick={copy}>
            {copied ? <Check /> : <Copy />}
            {copied ? "Copied" : "Copy instruction"}
          </Button>
        ) : (
          <Button disabled={busy || !!app.manifest.components.daemon} size="sm" onClick={issue}>
            <Share2 />
            {busy ? "Working…" : "Create install instruction"}
          </Button>
        )}
      </div>
    </>
  );
}

export function AppActions({
  app,
  userId,
  refresh,
  page = false,
}: {
  app: AppDetail;
  userId: string;
  refresh: () => void;
  page?: boolean;
}) {
  const [panel, setPanel] = useState<LocalComponent | "share">();
  return (
    <div className="app-actions">
      {(["skill", "local", "daemon"] as const).map((component) => {
        if (!app.manifest.components[component]) return null;
        const Icon = icons[component];
        return (
          <Button
            key={component}
            variant="ghost"
            size="sm"
            aria-label={labels[component]}
            title={"Preview " + labels[component]}
            onClick={() => setPanel(component)}
          >
            <Icon aria-hidden />
            <span>{labels[component]}</span>
          </Button>
        );
      })}
      {page && (
        <div className="app-agent-tools">
          <PageAgentActions compact canFork={app.owned} />
        </div>
      )}
      {app.owned && (
        <Button variant="outline" size="sm" aria-label="Share" title="Share" onClick={() => setPanel("share")}>
          <Share2 aria-hidden />
          <span>Share</span>
        </Button>
      )}
      <Dialog
        open={!!panel}
        onOpenChange={(open: boolean) => {
          if (!open) setPanel(undefined);
        }}
      >
        {panel && (
          <DialogContent className="app-dialog">
            {panel === "share" ? (
              <ShareDialog app={app} onChanged={refresh} />
            ) : (
              <PreviewDialog app={app} component={panel} userId={userId} />
            )}
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
