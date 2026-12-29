import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { personOptions, type RegisteredPerson } from "@/components/omni/people-source";
import { useOfficeConnection, useOfficeEvents } from "@/lib/office-events";
import { useOfficeResource } from "@/lib/office-resource";
import { useOfficeDraft } from "@/lib/office-draft";
import { useAction } from "@/lib/api";
import { usePageTransition } from "@/lib/page-transition";
import { usePageForm } from "@/lib/pages/use-form";
import { Inbox } from "./Inbox";
import { NewGroup } from "./GroupDialog";
import { useDirectory } from "./use-directory";
import { Conversation } from "./Conversation";
import { address, chatUrl, type Hit, type Room, write } from "./model";
import { messagesPage } from "./schema";
import { mailboxFor, Messaging } from "./mailbox";
import { recentReadRoom } from "./timeline";
import "./messages.css";

const staysInMessages = (path: string) => /^\/messages(?:\/[\da-f-]{36})?$/.test(path);
export function Messages({ userId = "" }: { userId?: string }) {
  const { id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const transition = usePageTransition();
  const mailbox = mailboxFor(transition, userId);
  useSyncExternalStore(mailbox.subscribe, mailbox.snapshot);
  useOfficeDraft(mailbox.unsaved, staysInMessages);
  const [switching, setSwitching] = useState<{ id?: string; at?: number; from: string }>();
  const [navigationError, setNavigationError] = useState("");
  const controller = useRef<AbortController>(undefined);
  // The create receipt is authoritative while the refreshed inbox is in flight.
  const [newRoom, setNewRoom] = useState<{ id: string; peerId?: string }>();
  const preparing = switching?.from === location.key ? switching : undefined;
  const selected = preparing ? preparing.id : id;
  const connection = useOfficeConnection();
  const inbox = useOfficeResource<{ rooms: Room[]; testContacts?: RegisteredPerson[] }>("/api/messages");
  const open = useCallback(
    async (next?: string, at?: number, replace = false) => {
      controller.current?.abort();
      const control = new AbortController();
      controller.current = control;
      setNavigationError("");
      const uri = (next ? chatUrl(next) : "/messages") + (at ? "?at=" + at : "");
      if (uri === location.pathname + location.search) {
        setSwitching(undefined);
        document
          .querySelector<HTMLTextAreaElement>(".im-conversation:not([data-test-view]) .im-text")
          ?.focus();
        return;
      }
      if (next && !at && connection === "online") {
        const ready = mailbox.revisit(inbox.data?.rooms.find((room) => room.id === next));
        if (ready) {
          setSwitching(undefined);
          navigate(uri + window.location.hash, { replace, state: { accessTicket: ready() } });
          return;
        }
      }
      setSwitching({ id: next, at, from: location.key });
      try {
        const prepare = await transition.prepare(uri, control.signal);
        if (control.signal.aborted) return;
        navigate(uri + window.location.hash, { replace, state: { accessTicket: prepare(), inbox: !next } });
      } catch (failure) {
        if (control.signal.aborted) return;
        if (next) mailbox.invalidate(next);
        setSwitching(undefined);
        setNavigationError(failure instanceof Error ? failure.message : "Unable to open chat.");
      }
    },
    [transition, navigate, location.key, location.pathname, location.search, connection, inbox.data, mailbox],
  );
  useLayoutEffect(() => () => controller.current?.abort(), [location.key]);
  useEffect(() => {
    if (!id || location.search) return;
    const visit = transition.takeVisit(chatUrl(id));
    if (visit && !document.hidden && navigator.onLine) mailbox.rememberVisit(id, visit);
  }, [id, location.search, transition, mailbox]);
  useEffect(() => {
    if (connection === "recovering" || connection === "offline" || inbox.error) mailbox.invalidate(null);
  }, [connection, inbox.error, mailbox]);
  useEffect(() => {
    mailbox.resume();
    const discard = () => mailbox.invalidate(null);
    document.addEventListener("visibilitychange", discard);
    window.addEventListener("offline", discard);
    window.addEventListener("ats:session-expired", discard);
    return () => {
      document.removeEventListener("visibilitychange", discard);
      window.removeEventListener("offline", discard);
      window.removeEventListener("ats:session-expired", discard);
      mailbox.pause();
    };
  }, [mailbox]);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const preferences = useAction();
  const updatePreference = (room: Room, field: "pinned" | "muted") =>
    void preferences.run(async () => {
      await write(
        address(room.id) + "/preferences",
        {
          muted: room.muted,
          pinned: room.pinned,
          [field]: !room[field],
        },
        "PUT",
      );
      inbox.refresh();
    });
  const search = useOfficeResource<{ items: Hit[] }>(
    query ? "/api/messages/search?" + new URLSearchParams({ q: query }) : null,
  );
  const contacts = useOfficeResource<{ people: RegisteredPerson[] }>("/api/people", userId);
  const directory = useDirectory(userId, contacts.data?.people, inbox.data?.testContacts, inbox.data?.rooms);
  useOfficeEvents("messages", (roomId) => {
    mailbox.markStale(roomId);
    inbox.refresh();
    search.refresh();
  });
  useOfficeEvents("people", contacts.refresh);
  const intent = useRef<{ key: string; clientId: string }>(undefined);
  const all = inbox.data?.rooms ?? [];
  const testContacts = inbox.data?.testContacts ?? [];
  const active = all.find((room) => room.id === selected);
  useEffect(() => {
    if (inbox.denied) {
      mailbox.retain([]);
      setNewRoom(undefined);
    } else if (inbox.data) {
      mailbox.retain(inbox.data.rooms);
      if (newRoom && inbox.data.rooms.some((room) => room.id === newRoom.id)) setNewRoom(undefined);
    }
  }, [inbox.data, inbox.denied, mailbox, newRoom]);
  function show(next: boolean) {
    form.change({ name: "", memberIds: [], kind: next ? "group" : "direct" });
    setCreating(next);
  }
  const filters = useRef<Record<string, unknown>>({});
  const form = usePageForm({
    page: messagesPage,
    initial: filters.current,
    view: "main",
    ready: Boolean(inbox.data),
    enabled: !id,
    error: inbox.error,
    options: () => ({
      people: personOptions(q ? directory.findPeople(q) : directory.people),
    }),
    loaded: (): object | undefined =>
      searching || (!contacts.data && !contacts.error)
        ? undefined
        : { rooms, matches: hits, testContacts, ...(q && search.error ? { error: search.error } : {}) },
    actions: {
      create: async (values) => {
        const input = {
          kind: values.kind,
          name: values.kind === "group" ? values.name : "",
          memberIds: values.memberIds,
        };
        const key = JSON.stringify(input);
        if (intent.current?.key !== key) intent.current = { key, clientId: crypto.randomUUID() };
        const result = await write<{ id: string; created: boolean }>("/api/messages", {
          ...input,
          clientId: intent.current.clientId,
        });
        intent.current = undefined;
        setCreating(false);
        form.change({ q: "", name: "", memberIds: [], kind: "direct" });
        setNewRoom({
          id: result.id,
          peerId: input.kind === "direct" ? (input.memberIds as string[])[0] : undefined,
        });
        inbox.refresh();
        await open(result.id);
        return result;
      },
    },
  });
  const q = String(form.values.q).trim();
  filters.current = { q: form.values.q, filter: form.values.filter };
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(q), 170);
    return () => clearTimeout(timer);
  }, [q]);
  useOfficeDraft(
    creating && Boolean(String(form.values.name).trim() || (form.values.memberIds as string[]).length),
  );
  const roomMatches = q ? directory.findChats(q) : all;
  const filtered: Room[] = all.filter(
    (room) =>
      form.values.filter === "all" ||
      (form.values.filter === "unread" ? room.unread > 0 : room.kind === "group"),
  );
  const visibleIds = new Set(filtered.map((room) => room.id));
  const matchingPeople = q && form.values.filter === "all" ? directory.findPeople(q) : [];
  const peers = new Set(matchingPeople.map((person) => person.id));
  const rooms: Room[] = !q
    ? filtered
    : [
        ...roomMatches.filter((room) => visibleIds.has(room.id)),
        ...filtered.filter((room) => room.peerId && peers.has(room.peerId) && !roomMatches.includes(room)),
      ];
  const searching: boolean = Boolean(
    q &&
    (query !== q ||
      (!search.data && !search.error) ||
      (!contacts.data && !contacts.error) ||
      (directory.indexing && /[a-z]/i.test(q))),
  );
  const hits: Hit[] =
    q && query === q ? (search.data?.items ?? []).filter((hit) => visibleIds.has(hit.roomId)) : [];

  // Resume a read conversation on desktop. Never mark an unread room read
  // on launch or navigate away from a requested Agent inbox or phone list.
  // Returning from a conversation explicitly chose the inbox. A resize
  // during the access check must not immediately navigate back into a room.
  const resumed = useRef(Boolean(id || location.state?.inbox));
  const layout = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (resumed.current || !inbox.data || id) return;
    resumed.current = true;
    if (
      location.state?.inbox ||
      location.search ||
      (layout.current?.clientWidth ?? 0) <= 730 ||
      preparing ||
      q ||
      creating ||
      form.pending ||
      layout.current?.contains(document.activeElement)
    )
      return;
    const recent = recentReadRoom(all);
    if (recent) void open(recent.id, undefined, true);
  }, [inbox.data, id, all, location, preparing, q, creating, form.pending, open]);

  const start = () => show(true);
  const direct = (person: RegisteredPerson) => {
    const existing =
      all.find((room) => room.peerId === person.id) ?? (newRoom?.peerId === person.id ? newRoom : undefined);
    if (existing) {
      form.change({ q: "" });
      return void open(existing.id);
    }
    void form.run("create", { kind: "direct", memberIds: [person.id], name: "" }).catch(() => {});
  };
  return (
    <Messaging.Provider
      value={{ mailbox, open, directory, testContacts, updatePreference, updating: preferences.pending }}
    >
      <div className="im-root">
        {preferences.error && <p role="alert">{preferences.error}</p>}
        <div ref={layout} className="im-layout" data-active={Boolean(selected)}>
          <Inbox
            active={selected}
            form={form}
            rooms={q ? rooms.filter((room) => !room.peerId || !peers.has(room.peerId)) : rooms}
            all={all}
            hits={hits}
            people={matchingPeople}
            direct={direct}
            searching={searching}
            start={start}
            error={
              navigationError ||
              inbox.error ||
              (q &&
                (contacts.error ||
                  (q === query && search.error) ||
                  (directory.unavailable && "Pinyin search is unavailable."))) ||
              (!creating && form.error) ||
              undefined
            }
            loaded={Boolean(inbox.data)}
            retry={() => {
              setNavigationError("");
              inbox.refresh();
              search.refresh();
              contacts.refresh();
            }}
          />
          {selected ? (
            <Conversation
              key={selected}
              id={selected}
              userId={userId}
              preparing={Boolean(preparing && selected !== id)}
              at={preparing?.at}
              room={active}
              testContacts={testContacts}
              refreshRooms={inbox.refresh}
              loaded={Boolean(inbox.data) && newRoom?.id !== selected}
              error={inbox.error}
            />
          ) : (
            <div className="im-idle" aria-hidden="true" />
          )}
        </div>
        {creating && (
          <NewGroup
            loading={!contacts.data && !contacts.error}
            error={contacts.error}
            retry={contacts.refresh}
            form={form}
            show={show}
          />
        )}
      </div>
    </Messaging.Provider>
  );
}
