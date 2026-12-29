import { useEffect } from "react";
import { Link, useBlocker, useLocation } from "react-router-dom";
import {
  Blocks,
  CalendarDays,
  Check,
  ChevronsUpDown,
  ContactRound,
  FileText,
  Grid2X2,
  MessageCircleMore,
  ScanFace,
  type LucideIcon,
} from "lucide-react";
import registry from "../../../../server/config/applications.json";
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
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useDocsIntent } from "@/lib/docs-navigation";
import { useOfficeResource } from "@/lib/office-resource";
import { blocksDraftNavigation, usePendingDrafts } from "@/lib/office-draft";
import "./applications.css";

type Application = (typeof registry)[number]["applications"][number];
type Domain = (typeof registry)[number];
const all = registry.flatMap((domain) => domain.applications);
const ats = all.find((app) => app.id === "ats")!;
const icons: Record<string, LucideIcon> = {
  messages: MessageCircleMore,
  docs: FileText,
  calendar: CalendarDays,
  "agent-apps": Blocks,
  people: ContactRound,
  ats: ScanFace,
};

export function applicationAt(pathname: string) {
  return (
    all.find((app) =>
      [app.home, ...(app.id === "ats" ? ["/recruitment"] : []), ...("aliases" in app ? (app.aliases ?? []) : [])].some(
        (path) => pathname === path || pathname.startsWith(path + "/"),
      ),
    ) ?? ats
  );
}

export function useApplications(userId?: string) {
  const { data, error, refresh } = useOfficeResource<{ domains: Domain[] }>(
    userId ? "/api/workspace/apps" : null,
    userId,
  );
  useEffect(() => {
    if (!userId) return;
    window.addEventListener("online", refresh);
    return () => window.removeEventListener("online", refresh);
  }, [userId, refresh]);
  return {
    domains: userId ? (data?.domains ?? []) : registry,
    status: !userId || data ? "ready" : error ? "error" : "loading",
    retry: refresh,
  } as const;
}

type Props = ReturnType<typeof useApplications> & { active: Application; unread?: number };
function Glyph({ app, size = 18 }: { app: Application; size?: number }) {
  const Icon = icons[app.id] ?? Grid2X2;
  return <Icon size={size} strokeWidth={1.9} aria-hidden="true" />;
}

export function AppSwitcher({
  active,
  domains,
  compact,
  unread,
  status,
  retry,
}: Props & { compact: boolean }) {
  const { hash } = useLocation();
  const intent = useDocsIntent();
  const group = registry.find((item) => item.applications.some((app) => app.id === active.id));
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={"Switch apps, current app " + active.name}
        title="Switch apps"
        render={
          <Button
            variant="ghost"
            size={compact ? "icon-lg" : "lg"}
            className={"app-trigger " + (compact ? "is-compact" : "")}
          />
        }
      >
        <span className="app-trigger-mark">
          <Grid2X2 size={20} strokeWidth={2.2} aria-hidden="true" />
        </span>
        {!compact && (
          <>
            <span className="brand-text">
              <strong>{active.name}</strong>
              <small>{group?.name}</small>
            </span>
            <ChevronsUpDown className="ml-auto size-3.5 text-muted-foreground" aria-hidden="true" />
          </>
        )}
        {active.id !== "messages" && Boolean(unread) && (
          <i className="app-unread-dot" aria-label={unread + " unread messages"} />
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent side="bottom" align="start" sideOffset={8} className="app-switcher">
        <div className="app-switcher-heading">Enterprise AI</div>
        {!domains.length &&
          (status === "error" ? (
            <DropdownMenuItem onClick={retry} closeOnClick={false}>
              Retry loading apps
            </DropdownMenuItem>
          ) : (
            <div role="status" className="px-3 py-2 text-sm text-muted-foreground">
              {status === "ready" ? "No apps available" : "Loading apps…"}
            </div>
          ))}
        {domains.map((domain, index) => (
          <DropdownMenuGroup key={domain.id}>
            {index > 0 && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{domain.name}</DropdownMenuLabel>
            {domain.applications.map((app) => (
              <DropdownMenuItem
                key={app.id}
                data-application={app.id}
                className="app-picker-item"
                aria-current={app.id === active.id ? "page" : undefined}
                render={<Link to={{ pathname: app.home, hash }} {...(app.home === "/docs" && active.id !== app.id ? intent?.(app.home) : {})} />}
              >
                <span className="app-tile">
                  <Glyph app={app} />
                </span>
                {app.name}
                {app.id === "messages" && Boolean(unread) && (
                  <span className="app-count">{unread! > 99 ? "99+" : unread}</span>
                )}
                {app.id === active.id && <Check aria-hidden="true" className="ml-auto size-4 text-primary" />}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function DraftGuard() {
  const dirty = usePendingDrafts();
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && blocksDraftNavigation(nextLocation.pathname) &&
      (currentLocation.pathname !== nextLocation.pathname ||
        (currentLocation.pathname === "/calendar/event" &&
          new URLSearchParams(currentLocation.search).get("id") !==
            new URLSearchParams(nextLocation.search).get("id"))),
  );
  // A background save can finish while the dialog is open.
  useEffect(() => {
    if (!dirty && blocker.state === "blocked") blocker.proceed();
  }, [dirty, blocker]);
  return (
    <Dialog
      open={blocker.state === "blocked"}
      onOpenChange={(open: boolean) => {
        if (!open && blocker.state === "blocked") blocker.reset();
      }}
    >
      <DialogContent className="">
        <DialogHeader className="">
          <DialogTitle className="">Leave before saving?</DialogTitle>
          <DialogDescription className="">
            Some changes have not synced yet. Stay here to finish saving, or leave and risk losing those
            changes.
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="">
          <Button variant="outline" onClick={() => blocker.reset?.()}>
            Stay here
          </Button>
          <Button variant="destructive" onClick={() => blocker.proceed?.()}>
            Leave anyway
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
