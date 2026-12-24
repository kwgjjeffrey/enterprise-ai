import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { BellOff, MessageCircleMore, MessagesSquare, Pin, Search, SquarePen, UsersRound, X } from "lucide-react";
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
import type { FormController } from "@/lib/pages/use-form";
import { chatUrl, type Hit, type Room, time } from "./model";

export function RoomIcon({ room, size = 40 }: { room: Room; size?: number }) {
  return room.kind === "group" ? (
    <span className="im-group-icon" style={{ width: size, height: size }}>
      <UsersRound aria-hidden="true" size={size * 0.49} />
    </span>
  ) : (
    <PersonAvatar name={room.name} src={room.avatarUrl} size={size} />
  );
}
function ChatLink({ room, active }: { room: Room; active: boolean }) {
  const { hash } = useLocation();
  return (
    <Link to={chatUrl(room.id) + hash} className="im-room-link" aria-current={active ? "page" : undefined}>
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
            {room.kind === "group" && room.lastSender ? room.lastSender + " · " : ""}
            {room.preview || "No messages yet"}
          </span>
          {room.unread > 0 && (
            <small className="im-count" data-muted={room.muted} aria-label={room.unread + " unread"}>
              {room.unread > 99 ? "99+" : room.unread}
            </small>
          )}
        </div>
      </div>
    </Link>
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
  if (rooms.length <= 36)
    return (
      <div className="im-list-scroll">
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

export function NewChat({
  form,
  open,
  show,
}: {
  form: FormController;
  open: boolean;
  show: (open: boolean) => void;
}) {
  const group = form.values.kind === "group";
  const members = form.values.memberIds as string[];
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
          {!group && members.length > 1 && <p role="alert">Choose one person or switch to Group.</p>}
          {form.error && <p role="alert">{form.error}</p>}
          <DialogFooter className="">
            <Button type="button" variant="outline" onClick={() => show(false)} disabled={form.pending}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={
                form.pending || !form.ready || (group ? !String(form.values.name).trim() : members.length !== 1)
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
  searching: boolean;
  loaded: boolean;
  error?: string;
  retry: () => void;
  start: () => void;
};
export function Inbox({ active, form, rooms, all, hits, searching, error, retry, loaded, start }: InboxProps) {
  const { hash } = useLocation();
  const fields = form.view.params.properties;
  const q = String(form.values.q).trim();
  const names = new Map(all.map((room) => [room.id, room.name]));
  const searchInput = useRef<HTMLDivElement>(null);
  const [displayed, setDisplayed] = useState("");
  useEffect(() => {
    if (!searching) setDisplayed(q);
  }, [searching, q]);
  return (
    <aside aria-label="Chats" className="im-sidebar">
      <header>
        <h1>Chats</h1>
        <Button onClick={start} variant="ghost" size="icon" title="New chat" aria-label="New chat">
          <SquarePen />
        </Button>
      </header>
      <div className="im-find" ref={searchInput}>
        <Search size={16} aria-hidden="true" />
        <SemanticControl field={fields.q} value={form.values.q} change={(q) => form.change({ q })} />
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
        <div className="im-list-scroll" key={displayed}>
          {rooms.length > 0 && <h3>Chats</h3>}
          {rooms.map((room) => (
            <ChatLink room={room} active={active === room.id} key={room.id} />
          ))}
          {hits.length > 0 && <h3>Messages</h3>}
          {hits.map((hit) => (
            <Link className="im-hit" key={hit.id} to={chatUrl(hit.roomId) + "?at=" + hit.seq + hash}>
              <strong>{names.get(hit.roomId)}</strong>
              <time>{time(hit.sentAt, true)}</time>
              <span>{hit.snippet || hit.fileName}</span>
            </Link>
          ))}
          {searching ? (
            <p className="im-hint" role="status">
              Searching…
            </p>
          ) : (
            !hits.length && !rooms.length && <p className="im-hint">No results for “{q}”</p>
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

export function Welcome({ start }: { start: () => void }) {
  const { hash } = useLocation();
  return (
    <section className="im-welcome">
      <div className="im-art">
        <MessagesSquare strokeWidth={1.5} />
      </div>
      <h2>Start a conversation</h2>
      <p>Choose a chat or bring your team together in a group.</p>
      <div>
        <Button onClick={start}>
          <SquarePen />
          New chat
        </Button>
        <Link to={"/people" + hash}>Browse directory</Link>
      </div>
    </section>
  );
}
