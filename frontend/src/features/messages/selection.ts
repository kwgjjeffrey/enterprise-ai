import { useCallback, useEffect, useState } from "react";
import { useChatDraft } from "@/features/chat/draft-context";
import { MAX_OBJECTS, objectDocument } from "@/features/chat/semantic-objects";
import type { Message } from "./model";
import { messageObject } from "./objects";

export type Selection = {
  items: Map<string, Message>;
  anchor?: number;
  warning?: string;
};

// Keep the version that the user actually checked. A later timeline refresh
// must never change the quoted content silently, even when a row scrolls out.
export function toggleSelection(
  previous: Selection | null,
  message: Message,
  visible: readonly Message[],
  extend: boolean,
): Selection {
  const items = new Map(previous?.items);
  const anchor = previous?.anchor;
  const range =
    extend && anchor !== undefined && visible.some((row) => row.seq === anchor)
      ? visible.filter(
          (row) => row.seq >= Math.min(anchor, message.seq) && row.seq <= Math.max(anchor, message.seq),
        )
      : [message];
  const remove = items.has(message.id);
  for (const row of range) {
    if (row.removed) continue;
    if (remove) items.delete(row.id);
    else if (!items.has(row.id)) items.set(row.id, row);
  }
  if (items.size > MAX_OBJECTS)
    return {
      items: previous?.items ?? new Map(),
      anchor,
      warning: "Select up to " + MAX_OBJECTS + " messages.",
    };
  return { items, anchor: message.seq };
}

export function useMessageSelection(
  roomId: string,
  visible: { current: readonly Message[] },
  active: boolean,
  focusComposer: () => void,
) {
  const { insert } = useChatDraft();
  const [selection, setSelection] = useState<Selection | null>(null);
  const selecting = selection !== null;
  const start = () => setSelection({ items: new Map() });
  const toggle = useCallback(
    (row: Message, extend = false) => {
      const rows = visible.current;
      setSelection((previous) => toggleSelection(previous, row, rows, extend));
    },
    [visible],
  );
  const cancel = useCallback(() => {
    setSelection(null);
    focusComposer();
  }, [focusComposer]);
  useEffect(() => {
    if (!selecting) return;
    if (!active) {
      setSelection(null);
      return;
    }
    const escape = (e: KeyboardEvent) => {
      if (
        e.key !== "Escape" ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector('[role="dialog"],[role="menu"]')
      )
        return;
      e.preventDefault();
      cancel();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [active, cancel, selecting]);
  const apply = () => {
    if (!active || !selection?.items.size) return;
    const selected = [...selection.items.values()].sort((a, b) => a.seq - b.seq);
    const changed = selected.filter((m) => {
      const latest = visible.current.find((row) => row.id === m.id);
      return latest && (latest.removed || latest.revision !== m.revision);
    });
    if (changed.length) {
      const items = new Map(selection.items);
      for (const m of changed) items.delete(m.id);
      setSelection({ items, warning: "A message changed or was recalled. Check your selection." });
      return;
    }
    const [first, ...rest] = selected.map((m) => messageObject(roomId, m));
    insert(objectDocument(first, ...rest));
    setSelection(null);
  };
  return { selection, start, toggle, cancel, apply };
}
