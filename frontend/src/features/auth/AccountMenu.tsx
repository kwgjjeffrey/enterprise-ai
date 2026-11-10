import { ChevronsUpDown, LogOut } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { SessionControls } from "./AuthGate";

export function AccountMenu({ session, collapsed }: { session: SessionControls; collapsed: boolean }) {
  const { user, pending, error, signOut } = session;
  const initials = user.displayName.trim().split(/\s+/).slice(0, 2)
    .map((word) => Array.from(word)[0]).join("").toUpperCase();

  return <div className="mt-auto border-t border-border pt-3">
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${user.displayName}`}
        title={user.displayName}
        disabled={pending}
        render={<Button type="button" variant="ghost" size="lg" className={collapsed ? "w-full px-0" : "w-full justify-start px-1.5"} />}
      >
        <Avatar aria-hidden="true">
          {user.avatarUrl && <AvatarImage src={user.avatarUrl} alt="" referrerPolicy="no-referrer" />}
          <AvatarFallback>{initials}</AvatarFallback>
        </Avatar>
        {!collapsed && <>
          <span className="min-w-0 flex-1 truncate text-left">{user.displayName}</span>
          <ChevronsUpDown data-icon="inline-end" aria-hidden="true" />
        </>}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="min-w-48 max-w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>
            <span className="block truncate text-foreground">{user.displayName}</span>
            <span className="block truncate">{user.email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuItem onClick={signOut}>
            <LogOut aria-hidden="true" /> Sign out
          </DropdownMenuItem>
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    {error && <p role="alert" className={collapsed ? "sr-only" : "workflow-error"}>{error}</p>}
  </div>;
}
