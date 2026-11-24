import { useEffect, useState, type ReactNode } from "react";
import { ScanFace } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { request, send, useAction, useApi } from "@/lib/api";

export type User = { id: string; email: string; displayName: string; avatarUrl?: string | null };
export type PageAccess = { uri: string; navigationKeys?: string[]; allowed?: boolean; error?: string };
type Session = { accessAdmin?: boolean; pageAccess?: PageAccess | null; customPages?: string[] | null; required: boolean; user: User | null; providers: { id: string; label: string }[] };
export type SessionControls = { user: User; accessAdmin: boolean; pageAccess?: PageAccess | null; customPages?: string[] | null; refresh: () => void; refreshing: boolean; directoryError: string; signOut: () => void; pending: boolean; error: string };

export function AuthGate({ children, initialPage }: { children: (session?: SessionControls) => ReactNode; initialPage?: string }) {
  const [sessionPath] = useState(() => initialPage ? `/api/auth/session?${new URLSearchParams({workspace:"true",page:initialPage})}` : "/api/auth/session?workspace=true");
  const session = useApi<Session>(sessionPath);
  const signOut = useAction();
  const refreshDirectory = useAction();
  useEffect(() => {
    window.addEventListener("ats:session-expired", session.retry);
    return () => window.removeEventListener("ats:session-expired", session.retry);
  }, [session.retry]);

  if (session.data && !session.data.required) return children();
  if (session.data?.user) return children({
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
        <span className="brand-mark auth-brand"><ScanFace size={22} aria-hidden="true" /></span>
        <CardTitle><h1>Sign in to ATS Workspace</h1></CardTitle>
        <p className="workflow-muted">Use an approved account to access the recruiting workspace.</p>
      </CardHeader>
      <CardContent className="workflow-form">
        {failure && <p className="workflow-error" role="alert">{failure === "access" ? "This account is not approved for ATS Workspace." : "Sign-in could not be completed. Please try again."}</p>}
        {session.loading ? <p role="status">Checking your session…</p> : session.error ? <>
          <p className="workflow-error" role="alert">{session.error}</p>
          <Button variant="outline" onClick={session.retry}>Retry</Button>
        </> : session.data?.providers.map(({ id, label }) => <a key={id} className={buttonVariants()}
          href={`/api/auth/${id}/login?${new URLSearchParams({ returnTo })}`}>Continue with {label}</a>)}
      </CardContent>
    </Card>
  </main>;
}
