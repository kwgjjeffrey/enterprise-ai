import { useRef, type ComponentProps } from "react";
import { SemanticMentionPicker as Picker } from "@/components/assistant-ui/semantic-mention";
import type { Reference } from "./model";
import { reference } from "./model";

// Popover dismissal and item activation can occur in the same event.
export function InlinePicker({
  anchor,
  finish,
  preparing,
}: {
  preparing?: boolean;
  anchor: ComponentProps<typeof Picker>["anchor"];
  finish: (result: Reference | "erase" | "cancel") => void;
}) {
  const done = useRef(false);
  function end(result: Parameters<typeof finish>[0]) {
    if (done.current) return;
    done.current = true;
    finish(result);
  }
  return (
    <Picker
      inline
      preparing={preparing}
      anchor={anchor}
      onSelect={(item) => end(reference(item))}
      onClose={() => end("cancel")}
      onErase={() => end("erase")}
    />
  );
}
