import { createContext, useContext } from "react";
import { Deliveries, type Draft } from "./delivery";
import type { Room, Timeline } from "./model";
import { authorizedVisit, type Visit } from "./timeline";

// The scope is the authenticated Workspace instance. A sign-out destroys
// access to this object, even if another user opens the very same room.
type Bookmark = { seq: number; offset: number; top: number };
type WindowEntry = {
  data: Timeline;
  checked: number;
  anchor?: Bookmark;
};

export class Mailbox {
  private boxes = new Map<string, Deliveries>();
  private drafts = new Map<string, Draft>();
  private recovered = new Set<string>();
  private tails = new Map<string, WindowEntry>();
  private visits = new Map<string, Visit>();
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
          this.drafts.set(key, { body: stored.body, references: stored.references, replyTo: stored.replyTo });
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
          JSON.stringify({ body: draft.body, references: draft.references, replyTo: draft.replyTo }),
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
  // Only a successful check for this exact unfiltered URI can issue a
  // new one-use ticket. Never extend its deadline on a cache hit.
  rememberVisit(id: string, visit: Visit) {
    this.visits.delete(id);
    if (this.visits.size >= 12) this.visits.delete(this.visits.keys().next().value!);
    this.visits.set(id, { ...visit, membersRevision: this.tails.get(this.key(id))?.data.membersRevision });
  }
  revisit(room?: Room) {
    if (!room || document.hidden || !navigator.onLine || !this.fresh(room)) return;
    return authorizedVisit(this.visits.get(room.id), room);
  }
  invalidate(id: string | null) {
    if (id) this.visits.delete(id);
    else this.visits.clear();
    this.markStale(id);
  }
  // A read receipt also emits a room event. A subsequent authorized window
  // may confirm unchanged membership, without renewing the page decision.
  markStale(id: string | null) {
    for (const entry of this.tails.values()) {
      if (!id || entry.data.id === id) entry.checked = 0;
    }
  }
  read(room: Room | undefined, peer?: string) {
    if (!room) return;
    const entry = this.tails.get(this.key(room.id, peer));
    if (entry?.data.membersRevision === room.membersRevision) return entry;
  }
  fresh(room?: Room, peer?: string) {
    const entry = this.read(room, peer);
    return Boolean(room && entry && entry.checked && performance.now() - entry.checked < 120_000
      && entry.data.revision >= room.revision && entry.data.lastSeq >= room.lastSeq);
  }
  touch(id: string, peer?: string) {
    const key = this.key(id, peer);
    const value = this.tails.get(key);
    if (!value) return;
    this.tails.delete(key);
    this.tails.set(key, value);
  }
  bookmark(id: string, peer: string | undefined, anchor?: Bookmark) {
    const value = this.tails.get(this.key(id, peer));
    if (value) value.anchor = anchor;
  }
  receive(data: Timeline, peer?: string, current = true) {
    const visit = this.visits.get(data.id);
    if (visit && !peer) {
      if (!data.members.some((member) => member.id === this.account)
          || (visit.membersRevision !== undefined && visit.membersRevision !== data.membersRevision))
        this.visits.delete(data.id);
      else if (current) visit.membersRevision = data.membersRevision;
    }
    this.box(data.id, peer).reconcile(data);
    const key = this.key(data.id, peer);
    const anchor = this.tails.get(key)?.anchor;
    this.tails.delete(key);
    if (this.tails.size >= 12) this.tails.delete(this.tails.keys().next().value!);
    this.tails.set(key, { data, checked: current ? performance.now() : 0, anchor });
  }
  forget(id: string, peer?: string) {
    const key = this.key(id, peer);
    this.recovered.delete(key);
    this.tails.delete(key);
    this.visits.delete(id);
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
    const allowed = new Map(rooms.map((room) => [room.id, room.membersRevision]));
    for (const [id, visit] of this.visits) {
      if (!allowed.has(id) || (visit.membersRevision !== undefined && visit.membersRevision !== allowed.get(id)))
        this.visits.delete(id);
    }
    for (const box of this.boxes.values()) {
      if (!allowed.has(box.roomId)) this.forget(box.roomId, box.contact);
    }
  }
  pause() {
    for (const box of this.boxes.values()) box.pause();
    this.tails.clear();
    this.visits.clear();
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
