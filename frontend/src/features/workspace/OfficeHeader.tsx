import type { Ref } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

export function OfficeHeader({
  open,
  expanded,
  trigger,
}: {
  open: () => void;
  expanded: boolean;
  trigger: Ref<HTMLButtonElement>;
}) {
  return (
    <div className="workspace-header-actions">
      {!expanded && (
        <Button
          ref={trigger}
          className="office-ask"
          title="Ask assistant"
          aria-label="Ask assistant"
          type="button"
          size="sm"
          variant="secondary"
          aria-expanded={expanded}
          aria-controls="workspace-assistant"
          onClick={open}
        >
          <Sparkles aria-hidden="true" />
          <span>Ask assistant</span>
        </Button>
      )}
    </div>
  );
}
