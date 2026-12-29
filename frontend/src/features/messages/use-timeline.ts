import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, request } from "@/lib/api";
import { useOfficeEvents, useOfficeConnection } from "@/lib/office-events";
import { merge, prepend } from "./timeline";
import { address, testHeaders, type Timeline, type Room, write } from "./model";
import { useMessaging } from "./mailbox";

type Position = { before: number } | { around: number } | "latest";
export function useTimeline(id: string, at: number, room?: Room, testContact?: string) {
  const { mailbox } = useMessaging();
  const connection = useOfficeConnection();
  const [initial] = useState(() => mailbox.read(room, testContact));
  const [savedWindow] = useState(() =>
    !at || initial?.data.items.some((row) => row.seq === at) ? initial?.data : undefined,
  );
  // A dirty window may be a delta base, but never paint it before the server
  // has confirmed access and returned recalls and membership changes.
  const [data, setData] = useState(() =>
    connection === "online" && mailbox.fresh(room, testContact) ? savedWindow : undefined,
  );
  const currentRoom = useRef(room);
  currentRoom.current = room;
  const online = useRef(connection);
  online.current = connection;
  const [error, setError] = useState("");
  const [denied, setDenied] = useState(false);
  const [target, setTarget] = useState<{ seq: number; edge: "first" | "last" | "center" }>();
  const last = useRef<Timeline | undefined>(savedWindow);
  const active = useRef<AbortController>(undefined);
  const queued = useRef(false);
  const timer = useRef<number>(undefined);
  const mounted = useRef(true);
  const load = useCallback(
    async function read(position?: Position) {
      clearTimeout(timer.current);
      timer.current = undefined;
      active.current?.abort();
      const control = new AbortController();
      active.current = control;
      queued.current = false;
      const current = last.current;
      let query = "";
      if (position && position !== "latest") {
        query = "around" in position ? "?around=" + position.around : "?before=" + position.before;
      } else if (!position && current) {
        query = current.later
          ? "?before=" +
            ((current.items.at(-1)?.seq ?? 0) + 1) +
            "&limit=" +
            Math.max(60, current.items.length)
          : "?sinceRevision=" + current.revision;
      }
      try {
        const result = await request<Timeline>(address(id) + query, {
          signal: control.signal,
          headers: testHeaders(testContact),
        });
        if (control.signal.aborted) throw new Error("Page changed.");
        if (result.id !== id) throw new Error("Unexpected conversation response.");
        const older = position && position !== "latest" && "before" in position;
        const next = older && current ? prepend(current, result) : merge(current, result);
        mailbox.receive(next, testContact, !queued.current);
        last.current = next;
        setError("");
        setDenied(false);
        setData(next);
        const first = next.items[0]?.seq ?? 0;
        const final = next.items.at(-1)?.seq ?? 0;
        if (position && position !== "latest" && "around" in position)
          setTarget({ seq: position.around, edge: "center" });
        else if (older && current && current.items[0] && next.items.some((m) => m.id === current.items[0].id))
          setTarget({ seq: current.items[0].seq, edge: "first" });
        else if (position || !current) setTarget({ seq: final, edge: "last" });
        return { first, last: final };
      } catch (error) {
        if (control.signal.aborted) throw error;
        mailbox.invalidate(id);
        if (error instanceof ApiError && [401, 403, 404].includes(error.status)) {
          last.current = undefined;
          mailbox.forget(id, testContact);
          setData(undefined);
          setDenied(true);
        }
        setError(error instanceof Error ? error.message : "Unable to load this conversation.");
        throw error;
      } finally {
        if (active.current === control) {
          active.current = undefined;
          if (queued.current && mounted.current)
            timer.current = window.setTimeout(() => {
              void read().catch(() => {});
            }, 80);
        }
      }
    },
    [id, testContact, mailbox],
  );
  const refresh = useCallback(() => {
    if (!mounted.current) return;
    if (active.current) {
      queued.current = true;
      return;
    }
    if (timer.current === undefined)
      timer.current = window.setTimeout(() => {
        void load().catch(() => {});
      }, 65);
  }, [load]);
  useOfficeEvents("messages", (roomId) => {
    if (!roomId || roomId === id) refresh();
  });
  useEffect(() => {
    mounted.current = true;
    mailbox.touch(id, testContact);
    const current = last.current;
    const covered = current && (!at || current.items.some((row) => row.seq === at));
    if (covered && at) setTarget({ seq: at, edge: "center" });
    if (!covered || online.current !== "online" || !mailbox.fresh(currentRoom.current, testContact)) {
      void load(at && !covered ? { around: at } : current ? undefined : "latest").catch(() => {});
    }
    return () => {
      mounted.current = false;
      clearTimeout(timer.current);
      active.current?.abort();
      active.current = undefined;
    };
  }, [load, at, mailbox, id, testContact]);
  return { data, load, refresh, denied, error, target, anchor: initial?.anchor };
}

export function useReceipts(
  id: string,
  userId: string,
  data: Timeline | undefined,
  atEnd: boolean,
  testContact?: string,
) {
  const acknowledged = useRef(0);
  const position = data?.items.at(-1)?.seq ?? 0;
  const known = data?.members.find((m) => m.id === userId)?.readSeq ?? 0;
  useEffect(() => {
    if (!atEnd || !position || position <= known) return;
    const send = () => {
      if (document.hidden || acknowledged.current >= position) return;
      acknowledged.current = position;
      void write(address(id) + "/read", { through: position }, "POST", testContact).catch(() => {
        if (acknowledged.current === position) acknowledged.current = known;
      });
    };
    const timer = window.setTimeout(send, 180);
    document.addEventListener("visibilitychange", send);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", send);
    };
  }, [id, atEnd, position, known, userId, testContact]);
}
