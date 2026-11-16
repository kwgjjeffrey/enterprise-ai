import { createContext, useContext } from "react";
import type { JSONContent } from "@tiptap/core";

export type PromptDraft = { id: string; document: JSONContent };
export const ChatDraftContext = createContext<{
  pending: PromptDraft | null;
  insert: (document: JSONContent) => void;
  consumed: (id: string) => void;
}>({ pending: null, insert: () => {}, consumed: () => {} });
export const useChatDraft = () => useContext(ChatDraftContext);

export const LocalPathContext = createContext<{
  available: boolean;
  pick: (kind: "file" | "directory") => Promise<string | null>;
}>({ available: false, pick: async () => { throw new Error("Connect the current Recruitment runtime to choose a local path."); } });
