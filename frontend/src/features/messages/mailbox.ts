import { createContext, useContext } from "react";
import { Deliveries, type Draft } from "./delivery";
import type { Room, Timeline } from "./model";

// The scope is the authenticated Workspace instance. A sign-out destroys
// access to this object, even if another user opens the very same room.
export class Mailbox {
  private boxes = new Map<string, Deliveries>();
  private drafts = new Map<string, Draft>();
  private recovered = new Set<string>();
  private tails = new Map<string, Timeline>();
  private listeners = new Set<() => void>();
  private version = 0;
  private changed = () => {
    this.version++;
    this.listeners.forEach((listener) => listener());
  };
  constructor(readonly account: string) {}
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.version;
  private key(id: string, peer?: string) {
    return id + "/" + (peer ?? "");
  }
  private storageKey(key: string) {
    return "messages." + JSON.stringify([this.account, key]);
  }
  box(id: string, peer?: string) {
    const key = this.key(id, peer);
    let box = this.boxes.get(key);
    if (!box) {
      box = new Deliveries(id, peer ?? this.account, peer, this.storageKey(key) + ".out", this.changed);
      this.boxes.set(key, box);
    }
    return box;
  }
  pending(id: string) {
    return this.boxes.get(this.key(id))?.items;
  }
  draft(id: string, peer?: string) {
    const key = this.key(id, peer);
    if (!this.recovered.has(key)) {
      this.recovered.add(key);
      try {
        const stored = JSON.parse(sessionStorage.getItem(this.storageKey(key)) ?? "null");
        if (typeof stored?.body === "string" && typeof stored.replyTo === "string")
          this.drafts.set(key, { body: stored.body, replyTo: stored.replyTo });
      } catch {
        /* Draft recovery is optional. */
      }
    }
    return this.drafts.get(key);
  }
  saveDraft(id: string, peer: string | undefined, draft: Draft) {
    const key = this.key(id, peer);
    this.recovered.add(key);
    const before = this.drafts.has(key);
    if (draft.body || draft.replyTo || draft.file) this.drafts.set(key, draft);
    else this.drafts.delete(key);
    try {
      if (draft.body || draft.replyTo)
        sessionStorage.setItem(
          this.storageKey(key),
          JSON.stringify({ body: draft.body, replyTo: draft.replyTo }),
        );
      else sessionStorage.removeItem(this.storageKey(key));
    } catch {
      /* Do not interrupt typing if storage is full. */
    }
    // Keep typing local to the composer. The sidebar needs a preview only
    // once this conversation is no longer active.
    if (before !== this.drafts.has(key)) this.changed();
  }
  get unsaved() {
    if (this.drafts.size) return true;
    for (const box of this.boxes.values()) if (box.items.some((item) => item.state !== "sent")) return true;
    return false;
  }
  tail(room: Room | undefined, peer?: string) {
    if (!room) return;
    const cached = this.tails.get(this.key(room.id, peer));
    if (cached?.membersRevision === room.membersRevision) return cached;
  }
  receive(data: Timeline, peer?: string) {
    this.box(data.id, peer).reconcile(data);
    if (data.later) return;
    const key = this.key(data.id, peer);
    this.tails.delete(key);
    if (this.tails.size >= 12) this.tails.delete(this.tails.keys().next().value!);
    this.tails.set(key, data);
  }
  forget(id: string, peer?: string) {
    const key = this.key(id, peer);
    this.recovered.delete(key);
    this.tails.delete(key);
    this.drafts.delete(key);
    try {
      sessionStorage.removeItem(this.storageKey(key));
    } catch {
      /* Optional storage. */
    }
    this.boxes.get(key)?.forget();
    if (this.boxes.delete(key)) this.changed();
  }
  retain(rooms: Room[]) {
    const allowed = new Set(rooms.map((room) => room.id));
    for (const box of this.boxes.values()) {
      if (!allowed.has(box.roomId)) this.forget(box.roomId, box.contact);
    }
  }
  pause() {
    for (const box of this.boxes.values()) box.pause();
    this.tails.clear();
  }
  resume() {
    for (const box of this.boxes.values()) box.resume();
  }
}

const mailboxes = new WeakMap<object, Mailbox>();
export function mailboxFor(workspace: object, account: string) {
  let mailbox = mailboxes.get(workspace);
  if (!mailbox || mailbox.account !== account) {
    mailbox = new Mailbox(account);
    mailboxes.set(workspace, mailbox);
  }
  return mailbox;
}
export const Messaging = createContext<{
  directory: ReturnType<typeof import("./use-directory").useDirectory>;
  testContacts: import("@/components/omni/people-source").RegisteredPerson[];
  mailbox: Mailbox;
  open: (id?: string, at?: number) => void;
  updatePreference: (room: Room, field: "pinned" | "muted") => void;
  updating: boolean;
} | null>(null);
export function useMessaging() {
  const context = useContext(Messaging);
  if (!context) throw new Error("Messages is unavailable.");
  return context;
}
