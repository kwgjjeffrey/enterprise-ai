import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { send } from "@/lib/api";
import type { SessionControls } from "./AuthGate";

export function AgentConnect({ session }: { session?: SessionControls }) {
  const [pending,setPending]=useState(false), [error,setError]=useState("");
  async function connect() {
    setPending(true);setError("");
    try {
      const query=new URLSearchParams(window.location.search);
      const result=await send<{redirectUrl:string}>("/api/auth/agent/authorize","POST",{
        state:query.get("state"),challenge:query.get("challenge"),redirectUri:query.get("redirect_uri"),
      });
      window.location.assign(result.redirectUrl);
    }catch(error){setError(error instanceof Error?error.message:"Unable to connect.");setPending(false);}
  }
  return <main className="auth-page"><Card className="auth-card">
    <CardHeader><CardTitle><h1>Connect your local agent</h1></CardTitle>
      <p>Allow Recruitment Superpower on this computer to act with your workspace permissions.
        It can read and edit documents, spreadsheets, events, staff profiles and recruiting records, and read and send messages.</p>
      <p>Signing out of Enterprise AI revokes your connected agents’ access.</p>
    </CardHeader>
    <CardContent className="workflow-form">
      {session&&<p className="workflow-muted">{session.user.displayName} · {session.user.email}</p>}
      {error&&<p role="alert" className="workflow-error">{error}</p>}
      <Button disabled={pending} onClick={()=>void connect()}>{pending?"Connecting…":"Connect local agent"}</Button>
    </CardContent>
  </Card></main>;
}
