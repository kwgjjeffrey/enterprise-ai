import { MAX_OBJECTS, labelFor, objectPath, recordObject, type SemanticObject } from "../chat/semantic-objects";
import type { Message, Room } from "./model";

const chatPath = (id: string) => objectPath("chat", id);
export type Excerpt = { start: number; end: number };
// Capture before a pointer or keyboard menu takes focus. Use message text nodes
// only, excluding sender labels, quoted replies, timestamps and action buttons.
export function selectedMessages(row: HTMLElement | null, items: readonly Message[], clicked: Message) {
  const selection = row?.ownerDocument.getSelection();
  const stream = row?.closest(".im-stream");
  if (!row || !stream || !selection?.rangeCount || selection.isCollapsed) return;
  const range = selection.getRangeAt(0);
  const target = row.querySelector("[data-message-body]");
  if (!target || !range.intersectsNode(target)) return;
  const result: { message: Message; range: Excerpt }[] = [];
  const bySequence = new Map(items.map((m) => [m.seq, m]));
  const bodies =
    target.contains(range.startContainer) && target.contains(range.endContainer)
      ? [target]
      : Array.from(stream.querySelectorAll("[data-message-body]"));
  for (const body of bodies) {
    if (!range.intersectsNode(body)) continue;
    const message = bySequence.get(Number(body.closest<HTMLElement>(".im-row")?.dataset.seq));
    if (!message || message.removed || body.textContent !== message.body) return [];
    const part = range.cloneRange();
    if (!body.contains(part.startContainer)) part.setStart(body, 0);
    if (!body.contains(part.endContainer)) part.setEnd(body, body.childNodes.length);
    const excerpt = part.toString();
    if (!excerpt) continue;
    const before = body.ownerDocument.createRange();
    before.selectNodeContents(body);
    before.setEnd(part.startContainer, part.startOffset);
    const start = Array.from(before.toString()).length;
    const end = start + Array.from(excerpt).length;
    if (Array.from(message.body).slice(start, end).join("") !== excerpt) return [];
    result.push({ message, range: { start, end } });
    if (result.length > MAX_OBJECTS) break;
  }
  return result.some((entry) => entry.message.id === clicked.id) ? result : [];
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
  return recordObject("chat", room.id, room.name, room.membersRevision);
}
