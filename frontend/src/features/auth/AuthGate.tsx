import { useEffect, useRef, useState, type ReactNode } from "react";
import { Grid2X2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { embeddedTracePreview, tracePreviewConnect } from "@/lib/trace-preview-session";
import { request, send, useAction, useApi } from "@/lib/api";

export type User = { id: string; email: string; displayName: string; avatarUrl?: string | null };
export type PageAccess = { uri: string; navigationKeys?: string[]; allowed?: boolean; error?: string };
export type InitialRead = { path: string; data?: unknown; focusedFile?: string };
type Session = { initialRead?: InitialRead; accessAdmin?: boolean; pageAccess?: PageAccess | null; customPages?: string[] | null; required: boolean; user: User | null; providers: { id: string; label: string }[] };
export type SessionControls = { initialRead?: InitialRead; user: User; accessAdmin: boolean; pageAccess?: PageAccess | null; customPages?: string[] | null; refresh: () => void; refreshing: boolean; directoryError: string; signOut: () => void; pending: boolean; error: string };

// The server may have dispatched the ordinary session and resource GETs
// inside this navigation. Consume the private response once for this URL.
function initialSession(auth: string, uri?: string): Session | undefined {
  const element = document.getElementById("docs-entry");
  if (!(element instanceof HTMLScriptElement) || element.type !== "application/json") return;
  element.remove();
  if (!uri || embeddedTracePreview || tracePreviewConnect) return;
  try {
    const entry = JSON.parse(element.textContent ?? "");
    const session: Session = entry.session;
    if (entry.auth !== auth || !session.required || !session.user?.id ||
        session.pageAccess?.uri !== uri || !session.pageAccess.allowed) return;
    const focusedFile = document.querySelector<HTMLAnchorElement>("#docs-opening nav a:focus")?.pathname;
    return { ...session, initialRead: { path: entry.path, data: entry.data ?? undefined, focusedFile } };
  } catch {
    return undefined;
  }
}

export function AuthGate({ children, initialPage }: { children: (session?: SessionControls) => ReactNode; initialPage?: string }) {
  const [sessionPath] = useState(() => initialPage ? `/api/auth/session?${new URLSearchParams({workspace:"true",page:initialPage})}` : "/api/auth/session?workspace=true");
  const [initial] = useState(() => initialSession(sessionPath, initialPage));
  const session = useApi<Session>(sessionPath, initial);
  const signOut = useAction();
  const refreshDirectory = useAction();
  useEffect(() => {
    window.addEventListener("ats:session-expired", session.retry);
    return () => window.removeEventListener("ats:session-expired", session.retry);
  }, [session.retry]);

  if (tracePreviewConnect && session.data?.user) return <TracePreviewConnection />;
  if (embeddedTracePreview && !session.loading && !session.data?.user) return <TracePreviewConnection onConnected={session.retry} />;

  if (session.data && !session.data.required) return children();
  if (session.data?.user) return children({
    initialRead: session.data.initialRead,
    user: session.data.user,
    accessAdmin: session.data.accessAdmin === true,
    pageAccess: session.data.pageAccess,
    customPages: session.data.customPages,
    refresh: () => void refreshDirectory.run(async () => {
      const updated = await request<Session>(sessionPath);
      if (!updated.user || updated.user.id !== session.data?.user?.id) {
        session.retry();
        return;
      }
      if (!updated.customPages) throw new Error("Could not load your pages.");
      session.setData(updated);
    }),
    refreshing: refreshDirectory.pending,
    directoryError: refreshDirectory.error,
    pending: signOut.pending,
    error: signOut.error,
    signOut: () => void signOut.run(async () => {
      await send("/api/auth/logout", "POST", {});
      session.retry();
    }),
  });

  const failure = new URLSearchParams(window.location.search).get("authError");
  const returnTo = failure ? "/talent" : window.location.pathname + window.location.search + window.location.hash;
  return <main className="auth-page">
    <Card className="auth-card">
      <CardHeader>
        <span className="brand-mark auth-brand"><Grid2X2 size={22} aria-hidden="true" /></span>
        <CardTitle><h1>Sign in to Enterprise AI</h1></CardTitle>
        <p className="workflow-muted">Use an approved account to access your workspace.</p>
      </CardHeader>
      <CardContent className="workflow-form">
        {failure && <p className="workflow-error" role="alert">{failure === "access" ? "This account is not approved for Enterprise AI." : "Sign-in could not be completed. Please try again."}</p>}
        {session.loading ? <p role="status">Checking your session…</p> : session.error ? <>
          <p className="workflow-error" role="alert">{session.error}</p>
          <Button variant="outline" onClick={session.retry}>Retry</Button>
        </> : session.data?.providers.map(({ id, label }) => <a key={id} className={buttonVariants()}
          href={`/api/auth/${id}/login?${new URLSearchParams({ returnTo })}`}>Continue with {label}</a>)}
      </CardContent>
    </Card>
  </main>;
}


function TracePreviewConnection({ onConnected }: { onConnected?: () => void }) {
  const popup = useRef<Window | null>(null);
  const [status, setStatus] = useState("");
  useEffect(() => {
    const receive = async (event: MessageEvent) => {
      if (tracePreviewConnect || event.origin !== location.origin || event.source !== popup.current
        || event.data?.type !== "ats.trace-preview.ticket" || typeof event.data.ticket !== "string") return;
      const response = await fetch("/api/auth/trace-preview/redeem", {
        method: "POST",
        headers: {"Content-Type":"application/json"},
        body: JSON.stringify({ticket:event.data.ticket}),
      }).catch(() => undefined);
      if (!response?.ok) { setStatus("Could not connect the preview."); return; }
      popup.current?.close();
      onConnected?.();
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [onConnected]);
  async function connect() {
    if (!tracePreviewConnect) {
      popup.current = window.open("/jobs?ats-diagnostics=1&ats-preview-connect=1", "ats-trace-preview", "popup,width=640,height=700");
      if (!popup.current) setStatus("Allow pop-ups to connect the preview.");
      return;
    }
    if (!window.opener) { setStatus("Return to Agent Dev Suite and open the preview connection again."); return; }
    try {
      const response = await fetch("/api/auth/trace-preview/ticket", {method:"POST"});
      if (!response.ok) throw new Error();
      const data = await response.json();
      window.opener.postMessage({type:"ats.trace-preview.ticket",ticket:data.ticket},location.origin);
      setStatus("Preview connected. Return to Agent Dev Suite.");
    } catch { setStatus("Could not connect the preview."); }
  }
  return <main className="auth-page"><Card className="auth-card">
    <CardHeader><CardTitle><h1>ATS operation preview</h1></CardTitle></CardHeader>
    <CardContent className="workflow-form">
      <Button onClick={connect}>{tracePreviewConnect ? "Authorize read-only preview" : "Connect ATS preview"}</Button>
      {status && <p role="status">{status}</p>}
    </CardContent>
  </Card></main>;
}
