import { labelFor, type SemanticObject } from "../chat/semantic-objects";
import type { Message, Room } from "./model";

const chatPath = (id: string) => "sem://messages/chats/" + id;
export type Excerpt = { start: number; end: number };
export function selectedText(element: Element | null, body: string): Excerpt | undefined {
  const selection = element?.ownerDocument.getSelection();
  if (!element || element.textContent !== body || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  if (!element.contains(range.startContainer) || !element.contains(range.endContainer)) return;
  const prefix = range.cloneRange();
  prefix.selectNodeContents(element);
  prefix.setEnd(range.startContainer, range.startOffset);
  const start = Array.from(prefix.toString()).length;
  const end = start + Array.from(range.toString()).length;
  if (start < end && Array.from(body).slice(start, end).join("") === range.toString()) return { start, end };
}

// Only a display snapshot and a stable address go into the editor.
// Read authoritative contents, relationships and cursors together at submit time.
export function messageObject(roomId: string, m: Message, selection?: Excerpt): SemanticObject {
  if (m.removed) throw new Error("This message was recalled.");
  const chars = Array.from(m.body);
  const { start, end } = selection ?? { start: 0, end: chars.length };
  if (start < 0 || end > chars.length || (selection && start >= end))
    throw new Error("This selection changed.");
  const text = chars.slice(start, Math.min(end, start + 1000)).join("");
  const path = chatPath(roomId) + "/messages/" + m.id + (selection ? "#text=" + start + "," + end : "");
  const author = m.identity === "agent" ? (m.agent ?? "Assistant") : m.senderName;
  return {
    type: "message",
    path,
    name: labelFor(author + " · Message"),
    author,
    text,
    revision: m.revision,
    ...(m.attachment && { attachment: { name: m.attachment.name } }),
  };
}

export function chatObject(room: Room): SemanticObject {
  return { type: "chat", path: chatPath(room.id), name: room.name, revision: room.membersRevision };
}
