import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ContextMenu } from "@base-ui/react/context-menu";
import { ChatMenuPopup, RoomPreferences } from "./ChatMenu";
import { BellOff, MessageCircleMore, Pin, Search, SquarePen, UsersRound, X } from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import type { RegisteredPerson } from "@/components/omni/people-source";
import type { FormController } from "@/lib/pages/use-form";
import { chatUrl, type Hit, type Room, time } from "./model";
import { useMessaging } from "./mailbox";

export function Highlight({ text, q }: { text: string; q: string }) {
  const index = q ? text.toLocaleLowerCase().indexOf(q.toLocaleLowerCase()) : -1;
  if (index < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, index)}
      <mark>{text.slice(index, index + q.length)}</mark>
      {text.slice(index + q.length)}
    </>
  );
}

export function follow(event: React.MouseEvent, action: () => void) {
  if (event.button || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
  event.preventDefault();
  action();
}

export function RoomIcon({ room, size = 40 }: { room: Room; size?: number }) {
  return room.kind === "group" ? (
    <span className="im-group-icon" style={{ width: size, height: size }}>
      <UsersRound aria-hidden="true" size={size * 0.49} />
    </span>
  ) : (
    <PersonAvatar name={room.name} src={room.avatarUrl} size={size} />
  );
}
function ChatLink({ room, active, focused }: { room: Room; active: boolean; focused?: boolean }) {
  const { hash } = useLocation();
  const { mailbox, open } = useMessaging();
  const draft = !active && mailbox.draft(room.id);
  const pending = mailbox.pending(room.id);
  const failed = pending?.find((item) => item.state === "failed");
  const last = failed || pending?.at(-1);
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger
        render={<Link to={chatUrl(room.id) + hash} />}
        className="im-room-link"
        data-focused={focused}
        data-unread={room.unread > 0 && !room.muted}
        onClick={(e) => follow(e, () => open(room.id))}
        aria-current={active ? "page" : undefined}
      >
        <RoomIcon room={room} />
        <div className="im-room-copy">
          <div>
            <strong>{room.name}</strong>
            {room.pinned && <Pin size={12} aria-label="Pinned" />}
            {room.muted && <BellOff size={13} aria-label="Muted" />}
            <time dateTime={new Date(room.activityAt).toISOString()}>{time(room.activityAt, true)}</time>
          </div>
          <div>
            <span>
              {failed ? (
                <>
                  <b className="im-draft">Failed</b>
                  {failed.body || failed.file?.name}
                </>
              ) : draft ? (
                <>
                  <b className="im-draft">Draft</b>
                  {draft.body || draft.file?.name || "Reply"}
                </>
              ) : last ? (
                <>
                  {last.state !== "sent" && "Sending · "}
                  {last.body || last.file?.name}
                </>
              ) : (
                <>
                  {room.kind === "group" && room.lastSender ? room.lastSender.split(" · ")[0] + " · " : ""}
                  {room.preview || "No messages yet"}
                </>
              )}
            </span>
            {room.unread > 0 && (
              <small className="im-count" data-muted={room.muted} aria-label={room.unread + " unread"}>
                {room.unread > 99 ? "99+" : room.unread}
              </small>
            )}
          </div>
        </div>
      </ContextMenu.Trigger>
      <ChatMenuPopup>
        <RoomPreferences room={room} />
      </ChatMenuPopup>
    </ContextMenu.Root>
  );
}

function Recent({ rooms, active }: { rooms: Room[]; active?: string }) {
  const viewport = useRef<HTMLDivElement>(null);
  const virtual = useVirtualizer({
    count: rooms.length,
    estimateSize: () => 72,
    overscan: 6,
    getScrollElement: () => viewport.current,
    getItemKey: (index) => rooms[index].id,
    enabled: rooms.length > 36,
  });
  useEffect(() => {
    const index = rooms.findIndex((room) => room.id === active);
    if (index < 0) return;
    if (rooms.length > 36) virtual.scrollToIndex(index, { align: "auto" });
    else viewport.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest" });
  }, [active]);
  if (rooms.length <= 36)
    return (
      <div className="im-list-scroll" ref={viewport}>
        {rooms.map((room) => (
          <ChatLink room={room} active={active === room.id} key={room.id} />
        ))}
      </div>
    );
  return (
    <div className="im-list-scroll" ref={viewport}>
      <div style={{ position: "relative", height: virtual.getTotalSize() }}>
        {virtual.getVirtualItems().map((item) => (
          <div key={item.key} style={{ position: "absolute", top: item.start, left: 0, right: 0 }}>
            <ChatLink room={rooms[item.index]} active={active === rooms[item.index].id} />
          </div>
        ))}
      </div>
    </div>
  );
}

type TestProps = { form: FormController; contacts: RegisteredPerson[] };
function TestContacts({ form, contacts }: TestProps) {
  if (!contacts.length) return null;
  const launch = (contact?: RegisteredPerson) => {
    void form
      .run(
        "create",
        contact
          ? { kind: "direct", memberIds: [contact.id], name: "" }
          : { kind: "group", name: "Mock group", memberIds: contacts.map((p) => p.id) },
      )
      .catch(() => {});
  };
  return (
    <section className="im-tests" aria-label="Test contacts">
      <h3>Test contacts</h3>
      <p>Compare both sides of a private test chat.</p>
      <div>
        {contacts.map((contact) => (
          <Button
            type="button"
            size="sm"
            key={contact.id}
            variant="outline"
            aria-label={"Chat with " + contact.displayName}
            disabled={!form.ready || form.pending}
            onClick={() => launch(contact)}
          >
            <PersonAvatar name={contact.displayName} size={24} />
            {contact.displayName.split(" · ")[0]}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="ghost"
          disabled={!form.ready || form.pending}
          onClick={() => launch()}
        >
          <UsersRound />
          New test group
        </Button>
      </div>
    </section>
  );
}

export function NewChat({
  contacts,
  form,
  open,
  show,
}: {
  form: FormController;
  contacts: RegisteredPerson[];
  open: boolean;
  show: (open: boolean) => void;
}) {
  const group = form.values.kind === "group";
  const members = form.values.memberIds as string[];
  const tests = members.filter((id) => contacts.some((person) => person.id === id)).length;
  const mixed = tests > 0 && tests < members.length;
  const fields = form.view.params.properties;
  return (
    <Dialog
      open={open}
      onOpenChange={(next: boolean) => {
        if (!form.pending) show(next);
      }}
    >
      <DialogContent className="im-dialog">
        <DialogHeader className="">
          <DialogTitle className="">New chat</DialogTitle>
          <DialogDescription className="">
            {group
              ? "Invite up to 99 colleagues. New members can read earlier messages."
              : "Start a private conversation with one colleague."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            form.invoke("create");
          }}
        >
          <SemanticControl
            field={fields.kind}
            value={form.values.kind}
            change={(kind) => form.change({ kind })}
            disabled={form.pending}
          />
          {group && (
            <div>
              <label htmlFor="im-new-name">Group name</label>
              <SemanticControl
                id="im-new-name"
                field={fields.name}
                value={form.values.name}
                change={(name) => form.change({ name })}
                disabled={form.pending}
              />
            </div>
          )}
          <div>
            <label htmlFor="im-new-members">{group ? "Members" : "To"}</label>
            <SemanticControl
              id="im-new-members"
              field={fields.memberIds}
              value={members}
              change={(memberIds) => form.change({ memberIds })}
              choices={form.getOptions().people}
              disabled={form.pending}
            />
          </div>
          {!members.length && !group && <TestContacts contacts={contacts} form={form} />}
          {!group && members.length > 1 && <p role="alert">Choose one person or switch to Group.</p>}
          {group && mixed && <p role="alert">Test contacts and colleagues need separate chats.</p>}
          {form.error && <p role="alert">{form.error}</p>}
          <DialogFooter className="">
            <Button type="button" variant="outline" onClick={() => show(false)} disabled={form.pending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                form.pending ||
                !form.ready ||
                mixed ||
                (group ? !String(form.values.name).trim() : members.length !== 1)
              }
            >
              {group ? "Create group" : "Start chat"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

type InboxProps = {
  active?: string;
  form: FormController;
  rooms: Room[];
  all: Room[];
  hits: Hit[];
  people: RegisteredPerson[];
  direct: (person: RegisteredPerson) => void;
  searching: boolean;
  loaded: boolean;
  error?: string;
  retry: () => void;
  start: () => void;
};
export function Inbox({
  active,
  form,
  rooms,
  all,
  hits,
  people,
  direct,
  searching,
  error,
  retry,
  loaded,
  start,
}: InboxProps) {
  const { hash } = useLocation();
  const { open } = useMessaging();
  const fields = form.view.params.properties;
  const q = String(form.values.q).trim();
  const names = new Map(all.map((room) => [room.id, room.name]));
  const searchInput = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState("");
  const results = q
    ? [
        ...rooms.map((r) => ({ key: "room:" + r.id, label: r.name, activate: () => open(r.id) })),
        ...people.map((p) => ({ key: "person:" + p.id, label: p.displayName, activate: () => direct(p) })),
        ...hits.map((m) => ({
          key: "hit:" + m.id,
          label: names.get(m.roomId) + " " + (m.snippet || m.fileName),
          activate: () => open(m.roomId, m.seq),
        })),
      ]
    : [];
  const current = results.findIndex((item) => item.key === cursor);
  const sidebar = useRef<HTMLElement>(null);
  useEffect(() => {
    const shortcuts = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.defaultPrevented ||
        !sidebar.current?.clientWidth ||
        document.querySelector('[role="dialog"], [role="menu"]')
      )
        return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        const field = searchInput.current?.querySelector("input");
        field?.focus();
        field?.select();
      } else if (event.altKey && ["ArrowDown", "ArrowUp"].includes(event.key) && rooms.length) {
        event.preventDefault();
        const current = rooms.findIndex((room) => room.id === active);
        const index =
          current < 0 ? 0 : (current + (event.key === "ArrowDown" ? 1 : -1) + rooms.length) % rooms.length;
        open(rooms[index].id);
      }
    };
    window.addEventListener("keydown", shortcuts);
    return () => window.removeEventListener("keydown", shortcuts);
  }, [active, rooms, open]);
  useEffect(() => {
    setCursor("");
    sidebar.current?.querySelector(".im-list-scroll")?.scrollTo(0, 0);
  }, [q, form.values.filter]);
  useEffect(() => {
    if (current >= 0)
      sidebar.current?.querySelector('[data-focused="true"]')?.scrollIntoView({ block: "nearest" });
  }, [current, cursor]);
  return (
    <aside ref={sidebar} aria-label="Chats" className="im-sidebar">
      <header>
        <h1>Chats</h1>
        <Button onClick={start} variant="ghost" size="icon" title="New chat" aria-label="New chat">
          <SquarePen />
        </Button>
      </header>
      <div
        className="im-find"
        ref={searchInput}
        onBlur={() => setCursor("")}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
          if (!(event.target instanceof HTMLInputElement)) return;
          if (event.key === "Escape") {
            if (q) form.change({ q: "" });
            else document.querySelector<HTMLTextAreaElement>(".im-text")?.focus();
          }
          if ((event.key === "ArrowDown" || event.key === "ArrowUp") && results.length && !event.altKey) {
            event.preventDefault();
            const step = event.key === "ArrowDown" ? 1 : -1;
            const next =
              current < 0 && step === -1
                ? results.length - 1
                : (current + results.length + step) % results.length;
            setCursor(results[next].key);
          }
          if (event.key === "Enter" && q && results.length) {
            event.preventDefault();
            if (event.repeat || form.pending) return;
            event.target.blur();
            results[Math.max(0, current)].activate();
          }
        }}
      >
        <Search size={16} aria-hidden="true" />
        <SemanticControl field={fields.q} value={form.values.q} change={(q) => form.change({ q })} />
        {current >= 0 && (
          <span className="sr-only" role="status">
            {results[current].label}
          </span>
        )}
        {!form.values.q && (
          <kbd aria-hidden="true">{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
        )}
        {Boolean(form.values.q) && (
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label="Clear search"
            onClick={() => {
              form.change({ q: "" });
              searchInput.current?.querySelector("input")?.focus();
            }}
          >
            <X />
          </Button>
        )}
      </div>
      <div className="im-filters">
        <SemanticControl
          field={fields.filter}
          value={form.values.filter}
          change={(filter) => form.change({ filter })}
        />
      </div>
      {error && (
        <div role="alert">
          {error}{" "}
          <Button variant="outline" size="sm" onClick={retry}>
            Retry
          </Button>
        </div>
      )}
      {!loaded ? (
        !error && (
          <p className="im-hint" role="status">
            Loading chats…
          </p>
        )
      ) : q ? (
        <div className="im-list-scroll">
          {rooms.length > 0 && <h3>Chats</h3>}
          {rooms.map((room) => (
            <ChatLink
              room={room}
              active={active === room.id}
              key={room.id}
              focused={cursor === "room:" + room.id}
            />
          ))}
          {people.length > 0 && <h3>People</h3>}
          {people.map((person) => (
            <Contact
              key={person.id}
              person={person}
              direct={direct}
              disabled={form.pending}
              focused={cursor === "person:" + person.id}
            />
          ))}
          {hits.length > 0 && <h3>Messages</h3>}
          {hits.map((hit) => (
            <Link
              className="im-hit"
              key={hit.id}
              data-focused={cursor === "hit:" + hit.id}
              to={chatUrl(hit.roomId) + "?at=" + hit.seq + hash}
              onClick={(e) => follow(e, () => open(hit.roomId, hit.seq))}
            >
              <strong>{names.get(hit.roomId)}</strong>
              <time>{time(hit.sentAt, true)}</time>
              <span>
                <Highlight text={hit.snippet || hit.fileName || ""} q={q} />
              </span>
            </Link>
          ))}
          {searching ? (
            <p className="im-hint" role="status">
              Searching…
            </p>
          ) : (
            !hits.length && !rooms.length && !people.length && <p className="im-hint">No results for “{q}”</p>
          )}
        </div>
      ) : rooms.length ? (
        <Recent rooms={rooms} active={active} />
      ) : (
        <div className="im-no-chats">
          <MessageCircleMore size={28} strokeWidth={1.5} />
          {!all.length ? (
            <>
              <p>No chats yet</p>
              <Button variant="outline" size="sm" onClick={start}>
                Start a chat
              </Button>
            </>
          ) : (
            <p>{form.values.filter === "unread" ? "You’re all caught up" : "No groups yet"}</p>
          )}
        </div>
      )}
    </aside>
  );
}

function Contact({
  person,
  direct,
  disabled,
  focused,
}: {
  person: RegisteredPerson;
  direct: (person: RegisteredPerson) => void;
  disabled: boolean;
  focused?: boolean;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="im-person"
      disabled={disabled}
      data-focused={focused}
      onClick={() => direct(person)}
    >
      <PersonAvatar name={person.displayName} src={person.avatarUrl} size={32} />
      <span>
        <strong>{person.displayName}</strong>
        {person.email && <small>{person.email}</small>}
      </span>
    </Button>
  );
}

export function Welcome({
  start,
  form,
  contacts,
  people,
  rooms,
  direct,
}: TestProps & {
  start: () => void;
  people: RegisteredPerson[];
  rooms: Room[];
  direct: (person: RegisteredPerson) => void;
}) {
  const latest = rooms.reduce<Room | undefined>(
    (prev, room) => (!prev || prev.activityAt < room.activityAt ? room : prev),
    undefined,
  );
  return (
    <section className="im-welcome">
      <section className="im-start">
        <header>
          <h2>Messages</h2>
          <Button onClick={start}>
            <SquarePen />
            New chat
          </Button>
        </header>
        {latest && (
          <>
            <h3>Continue conversation</h3>
            <ChatLink room={latest} active={false} />
          </>
        )}
        {people.length > 0 && (
          <>
            <h3>Start a chat</h3>
            <div className="im-directory">
              {people.slice(0, 6).map((person) => (
                <Contact key={person.id} person={person} direct={direct} disabled={form.pending} />
              ))}
            </div>
          </>
        )}
      </section>
      <TestContacts form={form} contacts={contacts} />
      {form.error && <p role="alert">{form.error}</p>}
    </section>
  );
}
