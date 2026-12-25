import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { personOptions, type RegisteredPerson } from "@/components/omni/people-source";
import { useOfficeEvents } from "@/lib/office-events";
import { useOfficeResource } from "@/lib/office-resource";
import { useOfficeDraft } from "@/lib/office-draft";
import { usePageForm } from "@/lib/pages/use-form";
import { Inbox, NewChat, Welcome } from "./Inbox";
import { Conversation } from "./Conversation";
import { chatUrl, type Hit, type Room, write } from "./model";
import { messagesPage } from "./schema";
import "./messages.css";

export function Messages({ userId = "" }: { userId?: string }) {
  const { id } = useParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const inbox = useOfficeResource<{ rooms: Room[]; testContacts?: RegisteredPerson[] }>("/api/messages");
  const search = useOfficeResource<{ items: Hit[] }>(
    query ? "/api/messages/search?" + new URLSearchParams({ q: query }) : null,
  );
  const contacts = useOfficeResource<RegisteredPerson[]>(!id || creating ? "/api/evaluators" : null);
  useOfficeEvents("messages", () => {
    inbox.refresh();
    search.refresh();
  });
  useOfficeEvents("people", contacts.refresh, !id || creating);
  const intent = useRef<{ key: string; clientId: string }>(undefined);
  const all = inbox.data?.rooms ?? [];
  const testContacts = inbox.data?.testContacts ?? [];
  const active = all.find((room) => room.id === id);
  function show(next: boolean) {
    if (!next) form.change({ name: "", memberIds: [], kind: "direct" });
    setCreating(next);
  }
  const form = usePageForm({
    page: messagesPage,
    view: "main",
    ready: Boolean(inbox.data),
    enabled: !id,
    error: inbox.error || search.error,
    options: () => ({
      people: personOptions([...(contacts.data ?? []).filter((p) => p.id !== userId), ...testContacts]),
    }),
    loaded: (): object | undefined =>
      searching || (!contacts.data && !contacts.error) ? undefined : { rooms, matches: hits, testContacts },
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
        inbox.refresh();
        navigate(chatUrl(result.id) + hash);
        return result;
      },
    },
  });
  const q = String(form.values.q).trim();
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
  return (
    <div className="im-root">
      <div className="im-layout" data-active={Boolean(id)}>
        <Inbox
          active={id}
          form={form}
          rooms={rooms}
          all={all}
          hits={hits}
          searching={searching}
          start={start}
          error={inbox.error || search.error}
          loaded={Boolean(inbox.data)}
          retry={() => {
            inbox.refresh();
            search.refresh();
          }}
        />
        {id ? (
          <Conversation
            key={id}
            id={id}
            userId={userId}
            room={active}
            testContacts={testContacts}
            refreshRooms={inbox.refresh}
            loaded={Boolean(inbox.data)}
            error={inbox.error}
          />
        ) : (
          <Welcome start={start} form={form} contacts={testContacts} />
        )}
      </div>
      <NewChat contacts={testContacts} form={form} open={creating} show={show} />
    </div>
  );
}
