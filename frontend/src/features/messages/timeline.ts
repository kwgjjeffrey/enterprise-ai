import type { Message, Room, Timeline } from "./model";

export function recentReadRoom(rooms: Room[]) {
  let recent: Room | undefined;
  for (const room of rooms) {
    if (room.lastSeq && !room.unread && (!recent || room.activityAt > recent.activityAt)) recent = room;
  }
  return recent;
}

export type Visit = { prepare: () => string; checkedAt: number; membersRevision?: number };

export function authorizedVisit(visit: Visit | undefined, room: Room, now = performance.now()) {
  if (visit && visit.membersRevision === room.membersRevision && now - visit.checkedAt < 30_000)
    return visit.prepare;
}

// A delta can also include edits or reactions to messages outside the loaded
// range. Exclude those rows and bound the live tail to avoid unbounded growth.
export function merge(previous: Timeline | undefined, next: Timeline): Timeline {
  if (!previous || !next.delta || previous.id !== next.id) return next;
  const start = previous.items[0]?.seq ?? 1;
  const items = new Map<number, Message>(previous.items.map((m) => [m.seq, m]));
  for (const row of next.items) if (row.seq >= start) items.set(row.seq, row);
  const tail = [...items.values()].sort((a, b) => a.seq - b.seq).slice(-120);
  return { ...next, items: tail, earlier: (tail[0]?.seq ?? 1) > 1 };
}

// Keep the visible edge when paging back, with the same bounded DOM as the
// live tail. Avoid stitching snapshots across a revision gap.
export function prepend(previous: Timeline, older: Timeline): Timeline {
  const adjacent = previous.items[0]?.seq === (older.items.at(-1)?.seq ?? 0) + 1;
  if (previous.id !== older.id || previous.revision !== older.revision || !adjacent) return older;
  const items = [...older.items, ...previous.items].slice(0, 120);
  return { ...older, items, later: (items.at(-1)?.seq ?? 0) < older.lastSeq };
}
