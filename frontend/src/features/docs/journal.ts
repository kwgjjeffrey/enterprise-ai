import { pendingJournal } from "@/lib/office-journal";

/** Only pending edits live in IndexedDB. The account and document scope must
 * match an authenticated open before any recovery. Each edit has its own key,
 * so an ACK in one tab cannot erase unsubmitted edits from another. */
export type JournalEntry = {
  key: string;
  scope: string;
  generation: number;
  revision: number;
  bytes: Uint8Array;
};

export const { record, forget, recover } = pendingJournal<JournalEntry>("enterprise-docs");
