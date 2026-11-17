import type { JSONContent } from "@tiptap/core";

/** The editor document owns text and placeholder values; only this projection is sent. */
export function promptText(document: JSONContent): string {
  if (document.type === "text") return document.text ?? "";
  if (document.type === "promptField") return String(document.attrs?.value ?? "");
  if (document.type === "hardBreak") return "\n";
  return (document.content ?? []).map(promptText).join(document.type === "doc" ? "\n" : "");
}
