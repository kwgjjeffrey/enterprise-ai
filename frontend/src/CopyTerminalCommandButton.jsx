import { Button } from "./components/ui/button";
import React, { useState } from "react";

export function CopyTerminalCommandButton({ command, openTerminal }) {
  const [status, setStatus] = useState("");
  const [copying, setCopying] = useState(false);
  const commandToCopy = command?.trimEnd() ?? "";
  const canCopy = commandToCopy.length > 0 && !/[\r\n]/.test(commandToCopy);

  async function copyCommand() {
    setCopying(true);
    setStatus("");

    try {
      await navigator.clipboard.writeText(commandToCopy);
    } catch {
      setStatus("复制失败，请手动复制下方命令。");
      setCopying(false);
      return;
    }

    if (openTerminal) {
      try {
        await openTerminal();
        setStatus("命令已复制。切到终端，按 ⌘V 粘贴并回车。");
      } catch {
        setStatus("命令已复制，打开终端失败。请手动打开终端，粘贴并回车。");
      }
    } else {
      setStatus("命令已复制。打开系统终端后，按 ⌘V 粘贴并回车。");
    }
    setCopying(false);
  }

  return (
    <>
      <Button type="button" disabled={!canCopy || copying} onClick={copyCommand}>
        {openTerminal ? "复制命令并打开终端" : "复制命令"}
      </Button>
      {canCopy && <pre>{commandToCopy}</pre>}
      <p role="status">{status}</p>
    </>
  );
}
