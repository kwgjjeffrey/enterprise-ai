import type { ReactNode } from "react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Bell, BellOff, Pin, PinOff } from "lucide-react";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useMessaging } from "./mailbox";
import type { Room } from "./model";

export function ChatMenuPopup({ children }: { children: ReactNode }) {
  return (
    <ContextMenu.Portal>
      <ContextMenu.Positioner className="z-50">
        <ContextMenu.Popup className="im-menu rounded-lg bg-popover p-1 shadow-md ring-1 ring-foreground/10">
          {children}
        </ContextMenu.Popup>
      </ContextMenu.Positioner>
    </ContextMenu.Portal>
  );
}

export function RoomPreferences({ room }: { room: Room }) {
  const { updatePreference, updating } = useMessaging();
  return (
    <>
      <DropdownMenuItem disabled={updating} onClick={() => updatePreference(room, "pinned")}>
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
      <DropdownMenuItem disabled={updating} onClick={() => updatePreference(room, "muted")}>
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
    </>
  );
}
