import { useLocation } from "react-router-dom";
import { Bot, CopyPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useChatDraft } from "@/features/chat/draft-context";
import { pageAssetAt, pageAgentPrompt } from "./agent-prompts";

export function PageAgentActions() {
  const location = useLocation(), chat = useChatDraft();
  const asset = pageAssetAt(location.pathname,location.search);
  if(!asset) return null;
  const url = window.location.origin + location.pathname + location.search;
  return <>
    <Button size="sm" variant="outline" onClick={()=>chat.insert(pageAgentPrompt("build",asset,url))}><CopyPlus size={14} aria-hidden="true"/>Build another one</Button>
    <Button size="sm" variant="outline" onClick={()=>chat.insert(pageAgentPrompt("operate",asset,url))}><Bot size={14} aria-hidden="true"/>Give it to agent</Button>
  </>;
}
