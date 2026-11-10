import { useState } from "react";
import { Copy, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CodexChat } from "./CodexChat";

const origin = window.location.origin;
const startup = origin === "http://127.0.0.1:4183"
  ? "cargo run -p ats-daemon"
  : `ATS_WEB_ORIGIN=${origin} cargo run -p ats-daemon`;

function StartDaemon() {
  const [copyStatus, setCopyStatus] = useState("");

  async function copy() {
    try {
      await navigator.clipboard.writeText(startup);
      setCopyStatus("Copied. Paste the command into a terminal at the ATS project root.");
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

export function AssistantPanel({ closeAction }) {
  return <CodexChat setup={<StartDaemon />} closeAction={closeAction} />;
}
