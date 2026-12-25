import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { personOptions, type RegisteredPerson } from "@/components/omni/people-source";
import { useOfficeEvents } from "@/lib/office-events";
import { useOfficeResource } from "@/lib/office-resource";
import { useOfficeDraft } from "@/lib/office-draft";
import { useAction } from "@/lib/api";
import { usePageTransition } from "@/lib/page-transition";
import { usePageForm } from "@/lib/pages/use-form";
import { Inbox, NewChat, Welcome } from "./Inbox";
import { Conversation } from "./Conversation";
import { address, chatUrl, type Hit, type Room, write } from "./model";
import { messagesPage } from "./schema";
import { mailboxFor, Messaging } from "./mailbox";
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
  const [newRoom, setNewRoom] = useState<string>();
  const preparing = switching?.from === location.key ? switching : undefined;
  const selected = preparing ? preparing.id : id;
  const open = useCallback(
    async (next?: string, at?: number) => {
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
      setSwitching({ id: next, at, from: location.key });
      try {
        const prepare = await transition.prepare(uri, control.signal);
        if (!control.signal.aborted)
          navigate(uri + window.location.hash, { state: { accessTicket: prepare() } });
      } catch (failure) {
        if (control.signal.aborted) return;
        setSwitching(undefined);
        setNavigationError(failure instanceof Error ? failure.message : "Unable to open chat.");
      }
    },
    [transition, navigate, location.key, location.pathname, location.search],
  );
  useLayoutEffect(() => () => controller.current?.abort(), [location.key]);
  useEffect(() => {
    mailbox.resume();
    return () => mailbox.pause();
  }, [mailbox]);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const inbox = useOfficeResource<{ rooms: Room[]; testContacts?: RegisteredPerson[] }>("/api/messages");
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
  const contacts = useOfficeResource<RegisteredPerson[]>(!id || creating || query ? "/api/evaluators" : null);
  useOfficeEvents("messages", () => {
    inbox.refresh();
    search.refresh();
  });
  useOfficeEvents("people", contacts.refresh, !id || creating);
  const intent = useRef<{ key: string; clientId: string }>(undefined);
  const all = inbox.data?.rooms ?? [];
  const testContacts = inbox.data?.testContacts ?? [];
  const active = all.find((room) => room.id === selected);
  useEffect(() => {
    if (inbox.denied) mailbox.retain([]);
    else if (inbox.data) {
      mailbox.retain(inbox.data.rooms);
      if (inbox.data.rooms.some((room) => room.id === newRoom)) setNewRoom(undefined);
    }
  }, [inbox.data, inbox.denied, mailbox, newRoom]);
  function show(next: boolean) {
    if (!next) form.change({ name: "", memberIds: [], kind: "direct" });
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
      people: personOptions([...(contacts.data ?? []).filter((p) => p.id !== userId), ...testContacts]),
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
        show(false);
        setNewRoom(result.id);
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
  const filtered: Room[] = all.filter(
    (room) =>
      form.values.filter === "all" ||
      (form.values.filter === "unread" ? room.unread > 0 : room.kind === "group"),
  );
  const rooms: Room[] = q
    ? filtered.filter((room) => room.name.toLocaleLowerCase().includes(q.toLocaleLowerCase()))
    : filtered;
  const searching: boolean = Boolean(q && (query !== q || (!search.data && !search.error)));
  const visibleIds = new Set(filtered.map((room) => room.id));
  const hits: Hit[] =
    q && !searching ? (search.data?.items ?? []).filter((hit) => visibleIds.has(hit.roomId)) : [];
  const start = () => show(true);
  const people = [...(contacts.data ?? []).filter((p) => p.id !== userId), ...testContacts];
  const visiblePeople =
    q && form.values.filter === "all"
      ? people
          .filter(
            (p) =>
              !rooms.some((r) => r.peerId === p.id) &&
              [p.displayName, p.email, p.id].some((s) =>
                s?.toLocaleLowerCase().includes(q.toLocaleLowerCase()),
              ),
          )
          .slice(0, 12)
      : [];
  const direct = (person: RegisteredPerson) => {
    const existing = all.find((room) => room.peerId === person.id);
    if (existing) return void open(existing.id);
    void form.run("create", { kind: "direct", memberIds: [person.id], name: "" }).catch(() => {});
  };
  return (
    <Messaging.Provider value={{ mailbox, open, updatePreference, updating: preferences.pending }}>
      <div className="im-root">
        {preferences.error && <p role="alert">{preferences.error}</p>}
        <div className="im-layout" data-active={Boolean(selected)}>
          <Inbox
            active={selected}
            form={form}
            rooms={rooms}
            all={all}
            hits={hits}
            people={visiblePeople}
            direct={direct}
            searching={searching}
            start={start}
            error={navigationError || inbox.error || search.error || (!creating && form.error) || undefined}
            loaded={Boolean(inbox.data)}
            retry={() => {
              setNavigationError("");
              inbox.refresh();
              search.refresh();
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
              loaded={Boolean(inbox.data) && newRoom !== selected}
              error={inbox.error}
            />
          ) : (
            <Welcome
              start={start}
              form={form}
              contacts={testContacts}
              people={people.filter((p) => !testContacts.includes(p))}
              direct={direct}
              rooms={all}
            />
          )}
        </div>
        <NewChat contacts={testContacts} form={form} open={creating} show={show} />
      </div>
    </Messaging.Provider>
  );
}
