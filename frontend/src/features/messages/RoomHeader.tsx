import { useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { ArrowLeft, ChevronDown, Ellipsis, Info, Search, UsersRound } from "lucide-react";
import { RoomPreferences } from "./ChatMenu";
import { GroupSettings } from "./GroupSettings";
import { avatarFor } from "./avatars";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { RegisteredPerson } from "@/components/omni/people-source";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import { useOfficeConnection } from "@/lib/office-events";
import { follow } from "./Inbox";
import { useMessaging } from "./mailbox";
import type { Member, Room } from "./model";

type Props = {
  testContacts: RegisteredPerson[];
  compare?: () => void;
  room: Room;
  members: Member[];
  userId: string;
  refresh: () => void;
};
function RoomInfo({ room, members, close, testContacts }: Props & { close: () => void }) {
  const { hash } = useLocation();
  return (
    <Dialog
      open
      onOpenChange={(next: boolean) => {
        if (!next) close();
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
              </Link>
            ),
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RoomHeader(props: Props & { find: () => void; finding: boolean; loading: boolean }) {
  const [info, setInfo] = useState(false);
  const { room, members } = props;
  const trigger = useRef<HTMLButtonElement>(null);
  const closeSettings = () => {
    setInfo(false);
    trigger.current?.focus({ preventScroll: true });
  };
  const { hash } = useLocation();
  const status = useOfficeConnection();
  const { open } = useMessaging();
  return (
    <>
      <header className="im-header">
        <Link
          to={"/messages" + hash}
          className="im-back"
          aria-label={info && room.kind === "group" ? "Back to conversation" : "Back to chats"}
          onClick={(e) => follow(e, info && room.kind === "group" ? closeSettings : () => open())}
        >
          <ArrowLeft size={20} />
        </Link>
        <div>
          <h2 aria-label={room.name}>
            {room.kind === "group" ? (
              <Button
                ref={trigger}
                type="button"
                className="im-open-settings"
                variant="ghost"
                aria-controls={info ? "im-group-settings" : undefined}
                aria-expanded={info}
                title="Group settings"
                disabled={props.loading && !info}
                onClick={() => setInfo(!info)}
              >
                <b>{room.name}</b>
                <span>({members.length || room.memberCount})</span>
                <ChevronDown />
              </Button>
            ) : (
              room.name
            )}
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
          onClick={() => {
            setInfo(false);
            props.find();
          }}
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
              <DropdownMenuItem
                onClick={() => {
                  setInfo(false);
                  props.compare?.();
                }}
              >
                <UsersRound />
                View as test contact
              </DropdownMenuItem>
            )}
            <RoomPreferences room={room} />
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      {info &&
        (room.kind === "group" ? (
          <GroupSettings
            room={room}
            members={members}
            owner={room.ownerId === props.userId}
            loading={props.loading}
            testOnly={props.testContacts.length > 0}
            close={closeSettings}
            refresh={props.refresh}
            find={() => {
              if (!props.finding) props.find();
            }}
          />
        ) : (
          <RoomInfo {...props} close={() => setInfo(false)} />
        ))}
    </>
  );
}
