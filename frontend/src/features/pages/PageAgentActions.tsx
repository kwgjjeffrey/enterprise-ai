import { objectDocument } from "@/features/chat/semantic-objects";
import { useCurrentObject } from "@/features/chat/object-context";
import { useLocation } from "react-router-dom";
import { Bot, CopyPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChatDraft } from "@/features/chat/draft-context";
import { pageAssetAt, pageAgentPrompt } from "./agent-prompts";

export function PageAgentActions({
  canFork = true,
  compact = false,
}: {
  canFork?: boolean;
  compact?: boolean;
}) {
  const location = useLocation(),
    chat = useChatDraft();
  const currentObject = useCurrentObject();
  const asset = pageAssetAt(location.pathname, location.search);
  if (!asset) return null;
  const url = window.location.origin + location.pathname + location.search;
  return (
    <>
      {canFork && (
        <Button
          size={compact ? "icon-sm" : "sm"}
          variant={compact ? "ghost" : "outline"}
          aria-label="Build another one"
          title="Build another one"
          onClick={() => chat.insert(pageAgentPrompt("build", asset, url))}
        >
          <CopyPlus size={14} aria-hidden="true" />
          {!compact && "Build another one"}
        </Button>
      )}
      <Button
        size={compact ? "icon-sm" : "sm"}
        variant={compact ? "ghost" : "outline"}
        aria-label="Reference in assistant"
        title="Reference in assistant"
        onClick={() => {
          const source = currentObject();
          if (source) chat.insert(objectDocument(source));
        }}
      >
        <Bot size={14} aria-hidden="true" />
        {!compact && "Reference in assistant"}
      </Button>
    </>
  );
}
