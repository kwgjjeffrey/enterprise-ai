import type { MessageText } from "@/components/office-references/model";
import { request } from "@/lib/api";

export type Role = "owner" | "editor" | "viewer";
export type Member = { userId: string; name: string; role: Role };
export type Receipt = { id: string; revision: number; generation: number };
export type Item = {
  id: string;
  title: string;
  ownerId: string;
  ownerName: string;
  role: Role;
  updatedAt: number;
  revision: number;
  archived: boolean;
  excerpt: string;
};
export type Version = {
  revision: number;
  kind: string;
  title: string;
  actorId: string;
  name: string;
  changedAt: number;
};
export type Comment = MessageText & {
  id: string;
  actorId: string;
  name: string;
  quote: string;
  generation?: number;
  position?: { anchor: unknown; head: unknown };
  revision: number;
  resolved: boolean;
  createdAt: number;
};
export type Participant = { userId: string; name: string; clientId: number; position: unknown };
export type Result<T> = { items: T[]; more: boolean };
export type DocumentInfo = Receipt & {
  title: string;
  ownerId: string;
  role: Role;
  updatedBy: string;
  updatedAt: number;
  archived: boolean;
  accessRevision: number;
  members: Member[];
  commentCount: number;
};
export type Replica = DocumentInfo & { snapshot?: string; updates?: string[] };

export const documentPath = (id: string) => "/api/docs/" + encodeURIComponent(id);
export const errorMessage = (e: unknown) => (e instanceof Error ? e.message : "Could not sync the document.");

// Document edits have an acknowledgement and a scoped invalidation event.
// Evicting the entire ATS read cache for a caret movement would also unmount
// unrelated forms and cancel concurrent reads.
export function write<T>(
  path: string,
  method: "PUT" | "POST",
  data: unknown,
  options: Pick<RequestInit, "signal" | "keepalive"> = {},
) {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
    invalidate: false,
    ...options,
  });
}

export function fromBase64(value: string) {
  return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
}

export function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x4000));
  }
  return btoa(binary);
}

export function download(name: string, content: string, type = "text/plain;charset=utf-8") {
  const link = document.createElement("a");
  link.download = name.replace(/[\\/:*?"<>|]/g, "-");
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
