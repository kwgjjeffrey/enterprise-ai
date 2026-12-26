import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, Ellipsis, Info, Search, UsersRound } from "lucide-react";
import { RoomPreferences } from "./ChatMenu";
import { GroupDialog } from "./GroupDialog";
import { avatarFor } from "./avatars";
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
import { follow } from "./Inbox";
import { useMessaging } from "./mailbox";
import { address, type Member, type Room, write } from "./model";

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
  if (editing)
    return (
      <GroupDialog
        editing
        testOnly={testContacts.length > 0}
        name={draft.name}
        members={draft.memberIds}
        pending={save.pending}
        error={save.error}
        change={(patch) => setDraft((state) => ({ ...state, ...patch }))}
        cancel={close}
        submit={(name) =>
          void save.run(async () => {
            await write(address(room.id), { ...draft, name }, "PUT");
            refresh();
            close();
          })
        }
      />
    );
  return (
    <Dialog
      open
      onOpenChange={(next: boolean) => {
        if (!next && !save.pending) close();
      }}
    >
      <DialogContent className="im-dialog">
        <DialogHeader className="">
          <DialogTitle className="">{room.name}</DialogTitle>
          <DialogDescription className="">{members.length} members</DialogDescription>
        </DialogHeader>
        <div className="im-members">
          {members.map((m) =>
            testContacts.some((t) => t.id === m.id) ? (
              <span key={m.id}>
                <PersonAvatar name={m.displayName} src={avatarFor(m.id, m.avatarUrl)} size={30} />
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
      </DialogContent>
    </Dialog>
  );
}

export function RoomHeader(props: Props & { find: () => void; finding: boolean; loading: boolean }) {
  const [info, setInfo] = useState(false);
  const { room, members } = props;
  const { hash } = useLocation();
  const status = useOfficeConnection();
  const { open } = useMessaging();
  return (
    <>
      <header className="im-header">
        <Link
          to={"/messages" + hash}
          className="im-back"
          aria-label="Back to chats"
          onClick={(e) => follow(e, () => open())}
        >
          <ArrowLeft size={20} />
        </Link>
        <div>
          <h2 aria-label={room.name}>
            {room.name}
            {room.kind === "group" && <span> ({members.length || room.memberCount})</span>}
          </h2>
          {status === "offline" && <small>Offline</small>}
          {status === "recovering" && <small>Reconnecting…</small>}
        </div>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Search this chat"
          title="Search this chat"
          disabled={props.loading}
          onClick={props.find}
          aria-pressed={props.finding}
        >
          <Search />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={props.loading}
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
            {props.compare && (
              <DropdownMenuItem onClick={props.compare}>
                <UsersRound />
                View as test contact
              </DropdownMenuItem>
            )}
            <RoomPreferences room={room} />
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {info && <RoomInfo {...props} close={() => setInfo(false)} />}
    </>
  );
}
