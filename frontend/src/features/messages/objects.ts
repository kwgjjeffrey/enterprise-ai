import { clip, labelFor, type SemanticObject } from "../chat/semantic-objects";
import type { Message, Room, Timeline } from "./model";

const chatPath = (id: string) => "sem://messages/chats/" + id;
function linksFor(id: string) {
  const chat = chatPath(id);
  return { chat, messages: chat + "/messages", members: chat + "/members" };
}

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

// Project only fields that belong to the quote. In particular, a reply can itself
// contain someone else's text, and a private agent session never belongs here.
function metadata(roomId: string, m: Message) {
  const path = chatPath(roomId) + "/messages/" + m.id;
  const attachment =
    !m.removed && m.attachment
      ? { path: path + "/attachment", name: m.attachment.name, size: m.attachment.size }
      : null;
  return {
    id: m.id,
    path,
    seq: m.seq,
    author: m.senderName,
    senderId: m.senderId,
    revision: m.revision,
    sentAt: m.sentAt,
    removed: m.removed,
    attachment,
  };
}

export function messageObject(roomId: string, m: Message, selection?: Excerpt): SemanticObject {
  if (m.removed) throw new Error("This message was recalled.");
  const source = metadata(roomId, m);
  const chars = Array.from(m.body);
  const { start, end } = selection ?? { start: 0, end: chars.length };
  if (start < 0 || end > chars.length || start > end) throw new Error("This selection changed.");
  const text = chars.slice(start, Math.min(end, start + 1000)).join("");
  const path = source.path + (selection ? "#text=" + start + "," + end : "");
  const author = m.identity === "agent" ? (m.agent ?? "Assistant") : m.senderName;
  const name = labelFor(author + " · " + (text || source.attachment?.name || "Message"));
  const links = {
    ...linksFor(roomId),
    message: source.path,
    ...(source.attachment && { attachment: source.attachment.path }),
  };
  return {
    ...source,
    type: "message",
    path,
    name,
    text,
    start,
    end: start + Array.from(text).length,
    links,
    // Same revision-bound cursor as messages::objects::message's first page.
    next: end - start > 1000 ? ["t", m.id, m.revision, start, end, 1000].join(":") : null,
  };
}

export function chatObject(room: Room, timeline: Timeline): SemanticObject {
  const items = timeline.items
    .slice(-5)
    .map((m) => ({ ...metadata(room.id, m), ...clip(m.removed ? "" : m.body, 200) }));
  return {
    type: "chat",
    path: chatPath(room.id),
    id: room.id,
    name: room.name,
    kind: room.kind,
    memberCount: room.memberCount,
    revision: timeline.revision,
    links: linksFor(room.id),
    items,
    later: timeline.later,
    next:
      items.length && (timeline.earlier || timeline.items.length > items.length)
        ? String(items[0].seq)
        : null,
  };
}
