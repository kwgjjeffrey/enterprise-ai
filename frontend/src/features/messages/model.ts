import { request } from "@/lib/api";
import type { NativeSession } from "@/features/chat/page-bridge";

export type Room = {
  id: string;
  kind: "direct" | "group";
  name: string;
  ownerId: string;
  peerId: string | null;
  avatarUrl: string | null;
  memberCount: number;
  lastSeq: number;
  revision: number;
  membersRevision: number;
  unread: number;
  pinned: boolean;
  muted: boolean;
  activityAt: number;
  preview: string;
  lastSender: string;
};
export type Member = { id: string; displayName: string; avatarUrl: string | null; readSeq: number };
type Sender = { senderId: string; identity: "agent" | "self"; agent: NativeSession["agent"] | null };
export type Hit = Sender & {
  id: string;
  roomId: string;
  seq: number;
  sentAt: number;
  snippet: string;
  fileName: string | null;
};
export type Message = Sender & {
  id: string;
  clientId?: string | null;
  seq: number;
  revision: number;
  senderName: string;
  avatarUrl: string | null;
  threadId: string | null;
  body: string;
  sentAt: number;
  editedAt: number | null;
  removed: boolean;
  attachment: { name: string; size: number } | null;
  reply: (Sender & { id: string; seq: number; removed: boolean; body: string }) | null;
  reactions: { reaction: Reaction; count: number; mine: boolean }[];
};
export type Timeline = {
  id: string;
  items: Message[];
  members: Member[];
  lastSeq: number;
  revision: number;
  membersRevision: number;
  earlier: boolean;
  later: boolean;
  delta: boolean;
};
export type Upload = { name: string; data: string };
export const reactions = {
  like: "👍",
  heart: "❤️",
  celebrate: "🎉",
  done: "✅",
  eyes: "👀",
  smile: "😄",
} as const;
export type Reaction = keyof typeof reactions;
const names = { codex: "Codex", myflicker: "MyFlicker", workbuddy: "WorkBuddy" };
export const agentName = (agent: Sender["agent"]) => (agent ? names[agent] : "");
export const address = (id: string) => "/api/messages/" + encodeURIComponent(id);
export const chatUrl = (id: string) => "/messages/" + encodeURIComponent(id);
export const displaySize = (size: number) =>
  size < 1024
    ? size + " B"
    : size < 1048576
      ? Math.ceil(size / 1024) + " KB"
      : (size / 1048576).toFixed(1) + " MB";
export const testHeaders = (contact?: string): Record<string, string> =>
  contact ? { "X-Message-Test-Contact": contact } : {};
export function write<T>(
  url: string,
  data: unknown,
  method: "POST" | "PUT" = "POST",
  contact?: string,
  signal?: AbortSignal,
) {
  return request<T>(url, {
    method,
    signal,
    invalidate: false,
    headers: { "Content-Type": "application/json", ...testHeaders(contact) },
    body: JSON.stringify(data),
    timeoutMs: 30000,
  });
}

export function upload(file: File): Promise<Upload> {
  return new Promise((resolve, reject) => {
    if (!file.size || file.size > 10485760) {
      reject(new Error("Choose a non-empty file up to 10 MB."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("This file could not be opened."));
    reader.onload = () => resolve({ name: file.name, data: String(reader.result).split(",")[1] });
    reader.readAsDataURL(file);
  });
}
const timeFormat = new Intl.DateTimeFormat("en", { hour: "numeric", minute: "2-digit" });
const dayFormat = new Intl.DateTimeFormat("en", { month: "short", day: "numeric" });
const dateFormat = new Intl.DateTimeFormat("en", {
  month: "long",
  day: "numeric",
  weekday: "long",
  year: "numeric",
});
export function sameDay(a: number, b: number) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}
export function time(ms: number, short = false) {
  return short && !sameDay(Date.now(), ms) ? dayFormat.format(ms) : timeFormat.format(ms);
}
export function day(ms: number) {
  if (sameDay(Date.now(), ms)) return "Today";
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  return sameDay(yesterday.getTime(), ms) ? "Yesterday" : dateFormat.format(ms);
}
