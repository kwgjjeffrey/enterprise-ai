import { request } from "@/lib/api";
import type { docsVisit } from "@/lib/docs-navigation";
import { recover } from "./journal";
import { documentPath, type Replica } from "./network";

export async function readOpening(
  id: string, userId: string, signal: AbortSignal, visit?: ReturnType<typeof docsVisit>,
) {
  const path = documentPath(id) + "?since=0";
  let storageUnavailable = false;
  const [info, rows] = await Promise.all([
    visit?.take<Replica>(path, signal) ?? request<Replica>(path, { signal }),
    recover(JSON.stringify([userId, id])).catch(() => {
      storageUnavailable = true;
      return [];
    }),
  ]);
  signal.throwIfAborted();
  if (info.id !== id || !info.members.some((person) => person.userId === userId))
    throw new Error("Your account has changed. Reload before editing.");
  if (!info.snapshot) throw new Error("Missing document snapshot.");
  return { info, userId, rows, storageUnavailable };
}

export type Opening = Awaited<ReturnType<typeof readOpening>>;
export type FirstInput = {
  text: string;
  start: number;
  end: number;
  backward: boolean;
  scroll: number;
  key: string;
};

// The browser history contains only the one-use ticket. Never put a document
// snapshot or the contents of a private draft in a URL or history state.
let staged: { ticket: string; opening: Opening; input: FirstInput } | undefined;
export function stageOpening(ticket: string, opening: Opening, input: FirstInput) {
  staged = { ticket, opening, input };
  window.setTimeout(() => {
    if (staged?.ticket === ticket) staged = undefined;
  }, 15000);
}
export function takeOpening(ticket: unknown, id: string, userId: string) {
  const current = staged;
  if (
    !current ||
    current.ticket !== ticket ||
    current.opening.info.id !== id ||
    current.opening.userId !== userId
  )
    return;
  staged = undefined;
  return current;
}

// Only an interrupted first input is backed up in this tab. Once it has
// entered the normal Yjs journal (or been acknowledged), remove the copy.
const prefix = (userId: string) => "docs.first-input." + JSON.stringify(userId) + ".";
export function interruptedInputs(userId: string) {
  const drafts: { key: string; text: string }[] = [];
  try {
    const scope = prefix(userId);
    for (let i = 0; i < sessionStorage.length; i++) {
      const full = sessionStorage.key(i);
      if (!full?.startsWith(scope)) continue;
      const key = full.slice(scope.length);
      if (!/^[a-f0-9-]{36}$/.test(key)) continue;
      const text = sessionStorage.getItem(full);
      if (text) drafts.push({ key, text });
    }
  } catch {
    /* Storage is optional. */
  }
  return drafts;
}
export function backUpInput(userId: string, key: string, text: string) {
  try {
    if (text) sessionStorage.setItem(prefix(userId) + key, text);
    else sessionStorage.removeItem(prefix(userId) + key);
    return true;
  } catch {
    return false;
  }
}
export function forgetInput(userId: string, key: string) {
  backUpInput(userId, key, "");
}
