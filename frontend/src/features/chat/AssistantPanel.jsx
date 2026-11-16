import { useState } from "react";
import { Copy, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodexChat } from "./CodexChat";

const daemonUrl = import.meta.env.VITE_ATS_DAEMON_URL || "ws://127.0.0.1:4184/api/chat";
const daemonAddress = new URL(daemonUrl, window.location.href);
const daemonPort = daemonAddress.port || (daemonAddress.protocol === "wss:" ? "443" : "80");
const originArgument = "'" + window.location.origin.replaceAll("'", "'\\''") + "'";
const startup = `curl -fsSL --proto '=https' --proto-redir '=https' https://github.com/kwgjjeffrey/recruitment-superpower/releases/latest/download/install.sh | sh -s -- start --origin ${originArgument} --port ${daemonPort} --no-open`;

function StartDaemon() {
  const [copyStatus, setCopyStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(startup);
      setCopyStatus("Copied. Paste the command into your terminal to install and start Recruitment Superpower.");
    } catch {
      setCopyStatus("Clipboard unavailable. You can select the command above and copy it.");
    }
  }

  return <div className="daemon-setup">
    <pre><Terminal size={16} aria-hidden="true" /><code>{startup}</code></pre>
    <Button variant="outline" size="sm" onClick={copy}>
      <Copy data-icon="inline-start" aria-hidden="true" /> Copy startup command
    </Button>
    <p role="status">{copyStatus}</p>
  </div>;
}

export function AssistantPanel({ closeAction, userId }) {
  return <CodexChat userId={userId} daemonUrl={daemonUrl} setup={<StartDaemon />} closeAction={closeAction} />;
}
