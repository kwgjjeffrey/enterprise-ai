import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, Bell, BellOff, Ellipsis, Info, Pin, PinOff, UsersRound } from "lucide-react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { RegisteredPerson } from "@/components/omni/people-source";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import { useAction } from "@/lib/api";
import { useOfficeConnection } from "@/lib/office-events";
import { RoomIcon } from "./Inbox";
import { address, type Member, type Room, write } from "./model";
import { groupName, memberIds } from "./schema";

type Props = {
  testContacts: RegisteredPerson[];
  compare?: () => void;
  room: Room;
  members: Member[];
  userId: string;
  refresh: () => void;
};
function RoomInfo({ room, members, userId, refresh, close, testContacts }: Props & { close: () => void }) {
  const { hash } = useLocation();
  const editor = room.kind === "group" && room.ownerId === userId;
  const [draft, setDraft] = useState(() => ({
    name: room.name,
    memberIds: members.filter((m) => m.id !== userId).map((m) => m.id),
    expectedRevision: room.membersRevision,
  }));
  const [editing, setEditing] = useState(false);
  const save = useAction();
  return (
    <Dialog
      open
      onOpenChange={(next: boolean) => {
        if (!next && !save.pending) close();
      }}
    >
      <DialogContent className="im-dialog">
        <DialogHeader className="">
          <DialogTitle className="">{editing ? "Edit group" : room.name}</DialogTitle>
          <DialogDescription className="">
            {editing
              ? "Members can read the full chat history. Removing a member ends access."
              : members.length + " members"}
          </DialogDescription>
        </DialogHeader>
        {editing ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save.run(async () => {
                await write(address(room.id), draft, "PUT");
                refresh();
                close();
              });
            }}
          >
            <div>
              <label htmlFor="im-edit-name">Group name</label>
              <SemanticControl
                id="im-edit-name"
                field={groupName}
                value={draft.name}
                disabled={save.pending}
                change={(name) => setDraft({ ...draft, name: String(name) })}
              />
            </div>
            <div>
              <label htmlFor="im-edit-members">Members</label>
              <SemanticControl
                id="im-edit-members"
                field={memberIds}
                value={draft.memberIds}
                disabled={save.pending}
                choices={(testContacts.length ? testContacts : members).map((m) => ({
                  label: m.displayName,
                  value: m.id,
                }))}
                change={(values) =>
                  setDraft({ ...draft, memberIds: (values as string[]).filter((id) => id !== userId) })
                }
              />
            </div>
            {save.error && <p role="alert">{save.error}</p>}
            <DialogFooter className="">
              <Button variant="outline" type="button" onClick={close} disabled={save.pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={save.pending || !draft.name.trim()}>
                Save changes
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <div className="im-members">
              {members.map((m) =>
                testContacts.some((t) => t.id === m.id) ? (
                  <span key={m.id}>
                    <PersonAvatar name={m.displayName} size={30} />
                    {m.displayName}
                  </span>
                ) : (
                  <Link key={m.id} to={"/people/" + encodeURIComponent(m.id) + hash}>
                    <PersonAvatar name={m.displayName} src={m.avatarUrl} size={30} />
                    {m.displayName}
                    {room.kind === "group" && room.ownerId === m.id && <small>Owner</small>}
                  </Link>
                ),
              )}
            </div>
            {editor && (
              <DialogFooter className="">
                <Button onClick={() => setEditing(true)}>
                  <UsersRound />
                  Edit group
                </Button>
              </DialogFooter>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function RoomHeader(props: Props) {
  const [info, setInfo] = useState(false);
  const { room, members, refresh } = props;
  const { hash } = useLocation();
  const status = useOfficeConnection();
  const preferences = useAction();
  const change = (field: "muted" | "pinned") =>
    void preferences.run(async () => {
      await write(
        address(room.id) + "/preferences",
        { muted: room.muted, pinned: room.pinned, [field]: !room[field] },
        "PUT",
      );
      refresh();
    });
  return (
    <>
      <header className="im-header">
        <Link to={"/messages" + hash} className="im-back" aria-label="Back to chats">
          <ArrowLeft size={20} />
        </Link>
        <RoomIcon room={room} size={36} />
        <div>
          <h2>{room.name}</h2>
          <small>
            {room.kind === "group" ? members.length + " members" : "Direct message"}
            {room.muted && " · Muted"}
            {status !== "online" && (status === "offline" ? " · Offline" : " · Connecting…")}
          </small>
        </div>
        {props.compare && (
          <Button size="sm" variant="outline" onClick={props.compare}>
            Compare
          </Button>
        )}
        <Button
          variant="ghost"
          onClick={() => setInfo(true)}
          aria-label="Chat details"
          title="Chat details"
          size="icon"
        >
          <UsersRound />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={preferences.pending}
            aria-label="Chat options"
            title="Chat options"
            render={<Button variant="ghost" size="icon" />}
          >
            <Ellipsis />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="im-menu">
            <DropdownMenuItem onClick={() => setInfo(true)}>
              <Info />
              Chat details
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => change("pinned")}>
              {room.pinned ? (
                <>
                  <PinOff />
                  Unpin chat
                </>
              ) : (
                <>
                  <Pin />
                  Pin chat
                </>
              )}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => change("muted")}>
              {room.muted ? (
                <>
                  <Bell />
                  Unmute
                </>
              ) : (
                <>
                  <BellOff />
                  Mute
                </>
              )}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {preferences.error && <p role="alert">{preferences.error}</p>}
      {info && <RoomInfo {...props} close={() => setInfo(false)} />}
    </>
  );
}
