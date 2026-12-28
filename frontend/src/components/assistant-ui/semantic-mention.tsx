import { useCurrentObject } from "@/features/chat/object-context";
import type { SemanticObject } from "@/features/chat/semantic-objects";
import {
  categories,
  objectChoices,
  searchScope,
  type Category,
  type Choice,
  type SearchPage,
} from "@/features/chat/object-search";
import { useEffect, useMemo, useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Popover } from "@base-ui/react/popover";
import {
  BriefcaseBusiness,
  CalendarDays,
  Database,
  FileText,
  FileUser,
  ListChecks,
  SquareCheck,
  MessagesSquare,
  MessageSquareText,
  Search,
  Sheet,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { request, useApi } from "@/lib/api";
import type { AssetEntry } from "@/features/semantics/tree";
import { Button } from "@/components/ui/button";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import { avatarFor } from "@/features/messages/avatars";

const icons = {
  document: FileText,
  workbook: Sheet,
  taskList: ListChecks,
  task: SquareCheck,
  range: Sheet,
  event: CalendarDays,
  calendar: CalendarDays,
  chat: MessagesSquare,
  message: MessageSquareText,
  person: UserRound,
  job: BriefcaseBusiness,
  candidate: FileUser,
  application: UsersRound,
  asset: Database,
};
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const clock = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function HitIcon({ choice }: { choice: Choice }) {
  const { kind, hit } = choice;
  if (hit?.personId)
    return <PersonAvatar name={hit.name} src={avatarFor(hit.personId, hit.avatarUrl)} size={30} />;
  const Icon = icons[kind];
  return (
    <span aria-hidden className="mention-icon" data-kind={kind}>
      <Icon size={17} strokeWidth={1.65} />
    </span>
  );
}

type Results = { key: string; offset?: number; page?: SearchPage; error?: string; loading?: boolean };
const empty: SearchPage = { items: [], next: null };
function useObjectSearch(scope: Category, q: string) {
  const [result, setResult] = useState<Results>({ key: "" });
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify([scope, q, attempt]);
  // Reset both cursor and accumulated rows as one unit, including A → B → A.
  if (result.key !== key) setResult({ key, loading: true });
  const offset = result.key === key ? (result.offset ?? 0) : 0;
  const enabled = scope !== "assets";
  useEffect(() => {
    if (!enabled) return;
    const abort = new AbortController();
    const timer = window.setTimeout(
      () => {
        void request<SearchPage>("/api/objects/search", {
          method: "POST",
          body: JSON.stringify({ scope, q, offset }),
          headers: { "Content-Type": "application/json" },
          signal: abort.signal,
          invalidate: false,
          cache: "no-store",
        })
          .then((page) => {
            if (!abort.signal.aborted)
              setResult((old) => ({
                key,
                offset,
                page:
                  offset && old.key === key && old.page
                    ? { ...page, items: [...old.page.items, ...page.items] }
                    : page,
              }));
          })
          .catch((error) => {
            if (!abort.signal.aborted)
              setResult({
                key,
                offset,
                error: error instanceof Error ? error.message : "Search unavailable.",
              });
          });
      },
      q && !offset ? 110 : 0,
    );
    return () => {
      window.clearTimeout(timer);
      abort.abort();
    };
  }, [enabled, key, scope, q, offset]);
  const current = enabled && result.key === key ? result : undefined;
  const page = current?.page ?? empty;
  return {
    page,
    loading: enabled && (!current || current.loading),
    error: current?.error,
    retry: () => setAttempt((n) => n + 1),
    loadMore: () => {
      if (page.next === null || current?.loading) return;
      setResult({ key, page, offset: page.next, loading: true });
    },
  };
}

/** Discovery is shared. Only the assistant can capture a transient page selection. */
export function SemanticMentionPicker({
  anchor,
  inline = false,
  preparing = false,
  onSelect,
  onClose,
  onErase,
}: {
  anchor: HTMLElement | { getBoundingClientRect(): DOMRect; contextElement: Element };
  inline?: boolean;
  preparing?: boolean;
  onSelect: (object: SemanticObject) => void;
  onClose: () => void;
  onErase: () => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<Category>("all");
  const { scope, q } = searchScope(category, query);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const current = useCurrentObject();
  const [source] = useState(() => inline ? null : current());
  const results = useObjectSearch(scope, q);
  const needCatalog = scope === "assets" || (scope === "all" && Boolean(q));
  const catalog = useApi<{ assets: AssetEntry[] }>(needCatalog ? "/api/semantics/catalog" : null);
  const [assetLimit, setAssetLimit] = useState(40);
  const waitingForHits = preparing || Boolean(q && results.loading && !results.page.items.length);
  const choices = useMemo(
    () =>
      waitingForHits ? [] : objectChoices(source, results.page.items, catalog.data?.assets ?? [], scope, q),
    [source, results.page.items, catalog.data, scope, q, waitingForHits],
  );
  const loading = preparing || results.loading || (needCatalog && catalog.loading);
  const error = results.error || (needCatalog && catalog.error);
  const limit = assetLimit + results.page.items.length;
  const options = useMemo(() => choices.slice(0, limit), [choices, limit]);
  useEffect(() => {
    setAssetLimit(40);
    if (list.current) list.current.scrollTop = 0;
  }, [scope, q]);
  const more = results.page.next !== null;
  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side={inline ? "bottom" : "top"}
          align={inline ? "start" : "end"}
          sideOffset={8}
          collisionPadding={10}
          collisionAvoidance={inline ? undefined : { side: "none", align: "shift", fallbackAxisSide: "none" }}
          className="z-50"
        >
          <Popover.Popup
            initialFocus={input}
            finalFocus={false}
            onKeyDown={event => event.stopPropagation()}
            aria-label="Reference an object"
            className="mention-picker rounded-xl border border-border bg-popover text-popover-foreground shadow-lg"
          >
            <Combobox.Root
              inline
              open
              autoHighlight
              items={options}
              filteredItems={options}
              value={null}
              inputValue={query}
              onInputValueChange={(value, details) => {
                if (details.reason !== "item-press") setQuery(value);
              }}
              itemToStringLabel={(item: Choice) => item.title}
              onValueChange={(item) => {
                if (item) onSelect(item.object);
              }}
            >
              <div className="mention-find">
                <Search size={16} strokeWidth={1.6} aria-hidden />
                <Combobox.Input
                  ref={input}
                  autoFocus={inline}
                  aria-label="Search objects and assets"
                  placeholder={scope === "calendar" ? "Search people or events…" : "Search docs, messages, calendars, people…"}
                  maxLength={120}
                  autoComplete="off"
                  onKeyDownCapture={(event) => {
                    if (event.nativeEvent.isComposing) return;
                    if (event.key === "Backspace" && !query) {
                      event.preventDefault();
                      event.stopPropagation();
                      onErase();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      event.stopPropagation();
                      onClose();
                    } else if (event.key === "Enter" && ((loading && !options.length) || event.repeat)) {
                      event.preventDefault();
                      event.stopPropagation();
                    }
                  }}
                />
                {query && (
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Clear search"
                    onClick={() => {
                      setQuery("");
                      input.current?.focus();
                    }}
                  >
                    <X />
                  </Button>
                )}
              </div>
              <div role="group" aria-label="Search in" className="mention-filters">
                {(Object.keys(categories) as Category[]).map((key) => (
                  <Button
                    type="button"
                    size="xs"
                    variant="ghost"
                    key={key}
                    aria-pressed={scope === key}
                    onClick={() => {
                      if (query.trim() && !q) setQuery("");
                      setCategory(key);
                      input.current?.focus();
                    }}
                  >
                    {categories[key]}
                  </Button>
                ))}
              </div>
              {error && (
                <div role="alert" className="mention-status">
                  <span>{error}</span>
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      if (results.error) results.retry();
                      if (needCatalog && catalog.error) catalog.retry();
                      input.current?.focus();
                    }}
                  >
                    Retry
                  </Button>
                </div>
              )}
              {!options.length && !error && (
                <p role="status" className="mention-status">
                  {loading ? "Searching…" : q ? "No matches." : "Nothing to reference here yet."}
                </p>
              )}
              <Combobox.List
                className="mention-list"
                ref={list}
                aria-label="References"
                aria-busy={Boolean(loading)}
              >
                {(choice: Choice) => {
                  const when = choice.hit?.time ? new Date(choice.hit.time) : null;
                  return (
                    <Combobox.Item key={choice.object.path} value={choice} className="mention-choice">
                      <HitIcon choice={choice} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" dir="auto">
                          {choice.title}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">{choice.detail}</span>
                      </span>
                      {when && (
                        <time dateTime={when.toISOString()}>
                          {(when.toDateString() === new Date().toDateString() ? clock : date).format(when)}
                        </time>
                      )}
                    </Combobox.Item>
                  );
                }}
              </Combobox.List>
              {(more || choices.length > limit) && (
                <Button
                  type="button"
                  className="w-full"
                  size="sm"
                  variant="ghost"
                  disabled={Boolean(loading)}
                  onClick={() => {
                    if (more) results.loadMore();
                    else setAssetLimit((n) => n + 40);
                    input.current?.focus();
                  }}
                >
                  {loading ? "Loading…" : "Show more"}
                </Button>
              )}
            </Combobox.Root>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
