import { useEffect, useMemo, useRef, useState } from "react";
import type { RegisteredPerson } from "@/components/omni/people-source";
import type { Room } from "./model";
import { contactSearch, han, searchNames, type NameIndex, type Pronunciation } from "./search";

const noRooms: Room[] = [];
const noPeople: RegisteredPerson[] = [];

export function useDirectory(userId: string, contacts = noPeople, testContacts = noPeople, rooms = noRooms) {
  const people = useMemo(() => {
    const byId = new Map([...contacts, ...testContacts].map((person) => [person.id, person]));
    byId.delete(userId);
    return [...byId.values()];
  }, [contacts, testContacts, userId]);
  const [aliases, setAliases] = useState<NameIndex>(() => new Map());
  const [unavailable, setUnavailable] = useState(false);
  const worker = useRef<Worker>(undefined);
  const pending = useRef(new Set<string>());
  const names = useMemo(
    () =>
      new Set(
        [...people.map((p) => p.displayName), ...rooms.map((r) => r.name)].filter((name) => han.test(name)),
      ),
    [people, rooms],
  );
  useEffect(() => {
    const missing = [...names].filter((name) => !aliases.has(name) && !pending.current.has(name));
    if (!missing.length || unavailable) return;
    try {
      const current = (worker.current ??= new Worker(new URL("./pronunciation.worker.ts", import.meta.url), {
        type: "module",
      }));
      current.onmessage = ({ data }: MessageEvent<[string, Pronunciation][]>) => {
        if (worker.current !== current) return;
        for (const [name] of data) pending.current.delete(name);
        setAliases((old) => new Map([...old, ...data]));
      };
      current.onerror = () => setUnavailable(true);
      for (const name of missing) pending.current.add(name);
      current.postMessage(missing);
    } catch {
      setUnavailable(true);
    }
  }, [names, aliases, unavailable]);
  useEffect(
    () => () => {
      worker.current?.terminate();
      worker.current = undefined;
      pending.current.clear();
    },
    [],
  );
  const lookup = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  return {
    people,
    aliases,
    lookup,
    initial: (name: string) => {
      const letter = (aliases.get(name)?.initials || name).slice(0, 1).toUpperCase();
      return /^[A-Z]$/.test(letter) ? letter : "#";
    },
    findPeople: useMemo(() => contactSearch(people, aliases), [people, aliases]),
    findChats: useMemo(() => searchNames(rooms, (room) => room.name, aliases), [rooms, aliases]),
    indexing: useMemo(
      () => !unavailable && [...names].some((name) => !aliases.has(name)),
      [names, aliases, unavailable],
    ),
    unavailable,
  };
}
