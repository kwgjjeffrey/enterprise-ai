import { useSemanticObject } from "@/features/chat/object-context";
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowDown,
  ArrowUp,
  FileText,
  ListChecks,
  MessagesSquare,
  Paperclip,
  SendHorizontal,
  Sparkles,
  X,
} from "lucide-react";
import { avatarFor } from "./avatars";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import type { RegisteredPerson } from "@/components/omni/people-source";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { trimMessage, type InlineSpan, type MessageText } from "@/components/office-references/model";
import { InlineComposer, type MessageInput } from "@/components/office-references/InlineComposer";
import { objectDocument } from "@/features/chat/semantic-objects";
import { chatObject } from "./objects";
import { useMessageSelection } from "./selection";
import { useChatDraft } from "@/features/chat/draft-context";
import { useOfficeResource } from "@/lib/office-resource";
import { usePageForm } from "@/lib/pages/use-form";
import { address, agentName, displaySize, type Hit, type Message, type Room, sameDay } from "./model";
import { deliver } from "./delivery";
import { useMessaging } from "./mailbox";
import { PendingMessage } from "./PendingMessage";
import { FindInChat } from "./FindInChat";
import { EmojiButton } from "./EmojiButton";
import { ImageAttachment } from "./ImageAttachment";
import { roomPage } from "./schema";
import { RoomHeader } from "./RoomHeader";
import { MessageRow } from "./MessageRow";
import { useReceipts, useTimeline } from "./use-timeline";

type Props = {
  testContacts: RegisteredPerson[];
  id: string;
  preparing: boolean;
  at?: number;
  userId: string;
  room?: Room;
  refreshRooms: () => void;
  loaded: boolean;
  error?: string;
};
function seek(value: string | null) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : 0;
}
// Two projections of the same durable room. Only the account pane binds to
// the page bridge. Closing a comparison cannot change the signed-in identity.
export function Conversation(props: Props) {
  const [peer, setPeer] = useState<string>();
  const other = props.testContacts.find((person) => person.id === peer);
  const pair = Boolean(other && props.room?.ownerId === props.userId);
  return (
    <div className="im-pair" data-comparing={pair}>
      <Chat {...props} compare={pair ? undefined : setPeer} />
      {pair && other && (
        <Chat {...props} key={other.id} userId={other.id} testPeer={other} compare={setPeer} />
      )}
    </div>
  );
}
function Chat({
  id,
  preparing,
  at,
  userId,
  room,
  refreshRooms,
  loaded,
  error,
  testContacts,
  testPeer,
  compare,
}: Props & { testPeer?: RegisteredPerson; compare?: (next?: string) => void }) {
  const { hash, search } = useLocation();
  const { insert } = useChatDraft();
  const { mailbox } = useMessaging();
  const outbox = mailbox.box(id, testPeer?.id);
  const draft = mailbox.draft(id, testPeer?.id);
  const position = at ?? (preparing ? 0 : seek(new URLSearchParams(search).get("at")));
  const history = useTimeline(id, position, room, testPeer?.id);
  const { load, refresh, target } = history;
  const data = preparing ? undefined : history.data;
  const [showFind, setShowFind] = useState(false);
  const [lookup, setLookup] = useState("");
  const results = useOfficeResource<{ items: Hit[] }>(
    lookup && !testPeer ? "/api/messages/search?" + new URLSearchParams({ roomId: id, q: lookup }) : null,
  );
  let finding = false;
  const viewport = useRef<HTMLDivElement>(null);
  const composer = useRef<MessageInput>(null);
  const uploadControl = useRef<HTMLInputElement>(null);
  const [atEnd, setAtEnd] = useState(true);
  const pinnedToEnd = useRef(true);
  const keepPosition = (node: HTMLDivElement) => {
    const end = node.scrollHeight - node.scrollTop - node.clientHeight < 44;
    pinnedToEnd.current = end;
    setAtEnd(end);
  };
  const [highlight, setHighlight] = useState(0);
  const [references, setReferences] = useState<InlineSpan[] | undefined>(draft?.references);
  const [file, setFile] = useState<File | undefined>(draft?.file);
  const [fileError, setFileError] = useState("");
  const [drop, setDrop] = useState(false);
  const requestKey = useRef<{ key: string; clientId: string }>(undefined);
  const sentToEnd = useRef(false);
  const previousTarget = useRef<typeof target>(undefined);
  const editLast = useRef<(() => void) | null>(null);
  const initialRead = useRef<number>(undefined);
  const earlierAnchor = useRef<number>(undefined);
  const loadingEarlier = useRef(false);
  const promptedFocus = useRef(false);
  const blocked = history.denied || (loaded && !room);
  const visibleMessages = useRef<readonly Message[]>([]);
  useLayoutEffect(() => { visibleMessages.current = blocked ? [] : data?.items ?? []; }, [blocked, data?.items]);
  const focusComposer = useCallback(() => requestAnimationFrame(() => composer.current?.focus({preventScroll:true})), []);
  const {selection, start, toggle, apply, cancel} = useMessageSelection(
    id, visibleMessages, Boolean(!testPeer && !blocked && data?.id === id), focusComposer,
  );
  const currentChat = useSemanticObject(
    () => !blocked && data && room && data.id===room.id ? chatObject(room) : null,
    !testPeer,
  );
  const unavailable = blocked ? "This conversation is no longer available." : history.error || error;
  const first = data?.items[0]?.seq;
  const last = data?.items.at(-1)?.seq;
  const refreshAll = useCallback(() => {
    refresh();
    refreshRooms();
  }, [refresh, refreshRooms]);
  const jump = useCallback(
    (seq: number) => {
      const node = viewport.current?.querySelector('[data-seq="' + seq + '"]');
      if (node) {
        node.scrollIntoView({ block: "center" });
        setHighlight(seq);
        return;
      }
      void load({ around: seq }).catch(() => {});
    },
    [load],
  );
  useEffect(() => {
    if (!highlight) return;
    const timer = window.setTimeout(() => setHighlight(0), 3600);
    return () => window.clearTimeout(timer);
  }, [highlight]);
  useEffect(() => {
    if (testPeer || preparing) return;
    const shortcut = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('[role="dialog"]')) return;
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
        event.preventDefault();
        setShowFind(true);
        document.querySelector<HTMLInputElement>(".im-find-chat input")?.select();
      }
    };
    window.addEventListener("keydown", shortcut);
    return () => window.removeEventListener("keydown", shortcut);
  }, [testPeer, preparing]);
  const [visible, setVisible] = useState(false);
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const observer = new ResizeObserver(() => {
      const rendered = Boolean(node.clientWidth && node.clientHeight);
      setVisible(rendered);
      if (!rendered) return;
      // Attachment thumbnails, a growing composer and the mobile keyboard
      // can all change the visible end without a new timeline response.
      if (pinnedToEnd.current && !data?.later) node.scrollTop = node.scrollHeight;
      keepPosition(node);
    });
    observer.observe(node);
    if (node.firstElementChild) observer.observe(node.firstElementChild);
    return () => observer.disconnect();
  }, [Boolean(data), blocked, Boolean(room), data?.later]);
  useReceipts(id, userId, data, visible && atEnd && !blocked && !data?.later, testPeer?.id);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || !data) return;
    const opening = initialRead.current === undefined;
    if (opening) initialRead.current = data.members.find((n) => n.id === userId)?.readSeq ?? 0;
    const unread = (initialRead.current ?? 0) + 1;
    const saved = history.anchor;
    if (opening && !position && saved) {
      const mark = el.querySelector('[data-seq="' + saved.seq + '"]');
      el.scrollTop = mark ? el.scrollTop + mark.getBoundingClientRect().top - el.getBoundingClientRect().top - saved.offset : saved.top;
      previousTarget.current = target;
    } else if (opening && !position && unread <= data.lastSeq && !testPeer) {
      previousTarget.current = target;
      const marker = el.querySelector('[data-seq="' + unread + '"]');
      if (marker) {
        el.scrollTop = Math.max(
          0,
          marker.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop - 68,
        );
      } else if (unread < (first ?? 1)) {
        pinnedToEnd.current = false;
        setAtEnd(false);
        void load({ around: unread }).catch(() => {});
        return;
      }
    } else if (target && previousTarget.current !== target) {
      previousTarget.current = target;
      if (target.edge === "center") {
        el.querySelector('[data-seq="' + target.seq + '"]')?.scrollIntoView({ block: "center" });
        setHighlight(target.seq);
      } else if (target.edge === "first") {
        const original = el.querySelector('[data-seq="' + target.seq + '"]');
        if (original && earlierAnchor.current !== undefined)
          el.scrollTop += original.getBoundingClientRect().top - earlierAnchor.current;
        else original?.scrollIntoView({ block: "start" });
        earlierAnchor.current = undefined;
      } else {
        el.scrollTop = el.scrollHeight;
        setHighlight(0);
      }
    } else if ((atEnd && !data.later) || sentToEnd.current) {
      el.scrollTop = el.scrollHeight;
    }
    sentToEnd.current = false;
    keepPosition(el);
  }, [data, target, room?.id, outbox.items.length]);
  // Save the first visible message once, as we leave. Measuring every
  // scroll frame would make an open conversation needlessly expensive.
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node || blocked) return;
    return () => {
      if (pinnedToEnd.current && !data?.later) {
        mailbox.bookmark(id, testPeer?.id);
        return;
      }
      const top = node.getBoundingClientRect().top;
      for (const row of node.querySelectorAll<HTMLElement>("[data-seq]")) {
        const rect = row.getBoundingClientRect();
        if (rect.bottom <= top) continue;
        mailbox.bookmark(id, testPeer?.id, { seq: Number(row.dataset.seq), offset: rect.top - top, top: node.scrollTop });
        break;
      }
    };
  }, [mailbox, id, testPeer?.id, Boolean(data), blocked, data?.later]);
  const form = usePageForm({
    page: roomPage,
    enabled: !testPeer && !preparing,
    queued: ["send"],
    initial: { id, body: draft?.body ?? "", replyTo: draft?.replyTo ?? "" },
    view: "main",
    ready: Boolean(data && room && !blocked),
    error: unavailable || undefined,
    loaded: () =>
      data && room && !finding
        ? {
            room,
            ...(find && results.error ? { error: results.error } : {}),
            matches: results.data?.items ?? [],
            members: data.members,
            earlier: data.earlier,
            later: data.later,
            lastSeq: data.lastSeq,
            items: data.items.map((m) => ({ ...m, sessionAvailable: Boolean(m.threadId && m.agent) })),
          }
        : undefined,
    preparePatch: (patch, current, invocation) => {
      if (!invocation) return patch;
      if (Object.hasOwn(patch, "body")) {
        if (
          file || references?.length ||
          (current.body && current.body !== patch.body) ||
          (current.replyTo && current.replyTo !== patch.replyTo)
        )
          throw new Error("A message draft is open. Finish or discard it first.");
        if (invocation.assigned?.includes("action") && !invocation.session)
          throw new Error("Send from an active assistant session.");
        return { identity: "agent", replyTo: "", ...patch };
      }
      return patch;
    },
    actions: {
      earlier: async () => {
        if (!first || first <= 1) throw new Error("You are at the beginning of this conversation.");
        const original = viewport.current?.querySelector('[data-seq="' + first + '"]');
        earlierAnchor.current = original?.getBoundingClientRect().top;
        loadingEarlier.current = true;
        try {
          return await load({ before: first });
        } finally {
          loadingEarlier.current = false;
        }
      },
      latest: async () => load("latest"),
      locate: async (values) => {
        if (!values.position) throw new Error("Choose a message position.");
        return load({ around: Number(values.position) });
      },
      send: async (values, invocation) => {
        if (invocation && (!invocation.session || !invocation.assigned?.includes("body"))) {
          throw new Error("Provide the message text in an active assistant session.");
        }
        const body = String(values.body).trim();
        const attachment = invocation ? undefined : file;
        if (!body && !attachment) throw new Error("Write a message first.");
        const replyTo = String(values.replyTo || "");
        const clear = () => {
          form.change({ body: "", replyTo: "", identity: "agent" });
          setReferences(undefined);
          setFile(undefined);
          setFileError("");
          setHighlight(0);
          sentToEnd.current = true;
          if (data?.later) void load("latest").catch(() => {});
        };
        if (!invocation) {
          const queued = outbox.send({
            ...trimMessage({ body: String(values.body), references }), replyTo, file: attachment, parent,
          });
          clear();
          focusComposer();
          try {
            return await queued;
          } finally {
            refreshAll();
          }
        }
        const identity =
          invocation.assigned?.includes("identity") && values.identity === "self" ? "self" : "agent";
        const post = { body, identity, origin: invocation.session, replyTo: replyTo || null } as const;
        const key = JSON.stringify(post);
        if (requestKey.current?.key !== key) requestKey.current = { key, clientId: crypto.randomUUID() };
        const receipt = await deliver(id, post, requestKey.current.clientId);
        requestKey.current = undefined;
        clear();
        refreshAll();
        return receipt;
      },
    },
  });
  const change = useRef(form.change);
  change.current = form.change;
  const quote = useCallback((row: Message) => {
    change.current({ replyTo: row.id });
    requestAnimationFrame(() => composer.current?.focus());
  }, []);
  const body = String(form.values.body);
  const replyId = String(form.values.replyTo);
  const parent =
    data?.items.find((item) => item.id === replyId) ??
    (draft?.parent?.id === replyId ? draft.parent : undefined);
  const dirty = Boolean(body.trim() || file);
  const available = form.ready && !form.pending && !blocked;
  // The composer can receive Enter before either page access or history
  // completes. Hold that exact intent only in this mounted chat. A change
  // to the text, quote or sender, navigation or any read error cancels it.
  const [waiting, setWaiting] = useState<MessageText & { replyId: string; file?: File }>();
  const submit = () => {
    if (!dirty || waiting || form.pending || blocked || unavailable) return;
    if (available) form.invoke("send");
    else setWaiting({ body, references, replyId, file });
  };
  useLayoutEffect(() => {
    if (!waiting) return;
    if (
      waiting.body !== body ||
      waiting.references !== references ||
      waiting.replyId !== replyId ||
      waiting.file !== file ||
      unavailable ||
      blocked
    ) {
      setWaiting(undefined);
    } else if (available && !preparing && data?.members.some((member) => member.id === userId)) {
      setWaiting(undefined);
      form.invoke("send");
    }
  }, [waiting, body, references, replyId, file, unavailable, blocked, available, preparing, data, userId, form]);
  const find = String(form.values.find).trim();
  finding = find !== lookup || Boolean(lookup && !results.data && !results.error);
  const closeFind = () => {
    form.change({ find: "" });
    setShowFind(false);
    composer.current?.focus();
  };
  useEffect(() => {
    if (!find) {
      setLookup("");
      return;
    }
    setShowFind(true);
    const timer = window.setTimeout(() => setLookup(find), 140);
    return () => clearTimeout(timer);
  }, [find]);
  useLayoutEffect(() => {
    if (blocked) return;
    mailbox.saveDraft(id, testPeer?.id, { body, references, replyTo: replyId, file, parent });
  }, [mailbox, id, testPeer?.id, body, references, replyId, file, parent, blocked]);
  useLayoutEffect(() => {
    if (
      promptedFocus.current ||
      testPeer ||
      !room ||
      blocked ||
      !composer.current ||
      !window.matchMedia("(pointer: fine)").matches
    )
      return;
    promptedFocus.current = true;
    const active = document.activeElement;
    if (active === document.body || (active?.closest(".im-root") && !active.closest(".im-find")))
      composer.current.focus({ preventScroll: true });
  }, [room, blocked, testPeer, data]);
  useEffect(() => {
    if (blocked) return;
    if (outbox.items.some((item) => item.state === "sent")) refresh();
  }, [blocked, outbox, outbox.items.filter((item) => item.state === "sent").at(-1)?.clientId, refresh]);
  const choose = (files: FileList | null) => {
    if (!files?.length || !available) return;
    if (files.length > 1) {
      setFileError("Attach one file at a time.");
      return;
    }
    const next = files[0];
    if (next.size < 1 || next.size > 10485760) {
      setFileError("Choose a non-empty file up to 10 MB.");
      return;
    }
    setFile(next);
    setFileError("");
    composer.current?.focus();
  };
  if (blocked || !room || (!data && unavailable))
    return (
      <section className="im-loading">
        <p role={unavailable ? "alert" : "status"}>{unavailable || "Opening chat…"}</p>
        <div>
          {testPeer ? (
            <Button variant="outline" onClick={() => compare?.()}>
              Close comparison
            </Button>
          ) : (
            <Link to={"/messages" + hash}>Back to chats</Link>
          )}
          {unavailable && (
            <Button
              variant="outline"
              onClick={() => {
                refreshRooms();
                void load("latest").catch(() => {});
              }}
            >
              Retry
            </Button>
          )}
        </div>
      </section>
    );
  const members = data?.members ?? [];
  const memberMap = new Map(members.map((m) => [m.id, m.displayName]));
  const others = members.filter((m) => m.id !== userId);
  const testMembers = members.filter((m) => testContacts.some((t) => t.id === m.id));
  const testRoom =
    testMembers.length > 0 &&
    testMembers.length === members.length - 1 &&
    members.some((m) => m.id === room.ownerId);
  const peerChangeLocked = form.pending;
  const subject = testPeer && room.kind === "direct" ? (memberMap.get(room.ownerId) ?? room.name) : room.name;
  const editableId = data?.items
    .filter((item) => item.senderId === userId && !item.removed && !item.agent && item.body)
    .at(-1)?.id;
  const unreadAt = (initialRead.current ?? members.find((m) => m.id === userId)?.readSeq ?? 0) + 1;
  const typeEmoji = (value: string) => composer.current?.insertText(value);
  const referenceChat = () => {
    const chat = currentChat();
    if (chat) insert(objectDocument(chat));
  };
  return (
    <section
      className="im-conversation"
      aria-label={testPeer ? "View as " + testPeer.displayName : room.name}
      data-test-view={testPeer ? true : undefined}
      data-drop={drop}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes("Files")) {
          event.preventDefault();
          setDrop(true);
        }
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDrop(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDrop(false);
        choose(event.dataTransfer.files);
      }}
    >
      {testPeer ? (
        <header className="im-header im-peer-header">
          <PersonAvatar name={testPeer.displayName} src={avatarFor(testPeer.id, testPeer.avatarUrl)} size={36} />
          <div>
            <h2>{testPeer.displayName}</h2>
            <small>Test view · {subject}</small>
          </div>
          {testMembers.length > 1 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={peerChangeLocked}
                render={<Button size="sm" variant="outline" />}
              >
                Switch <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {testMembers
                  .filter((m) => m.id !== testPeer.id)
                  .map((m) => (
                    <DropdownMenuItem key={m.id} onClick={() => compare?.(m.id)}>
                      {m.displayName}
                    </DropdownMenuItem>
                  ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Button
            aria-label="Close comparison"
            variant="ghost"
            size="icon"
            disabled={peerChangeLocked}
            title={peerChangeLocked ? "Finish or clear this test draft first" : "Close comparison"}
            onClick={() => compare?.()}
          >
            <X />
          </Button>
        </header>
      ) : (
        <RoomHeader
          room={room}
          members={members}
          loading={!data || data.membersRevision !== room.membersRevision}
          find={() => (showFind ? closeFind() : setShowFind(true))}
          finding={showFind}
          userId={userId}
          refresh={refreshAll}
          testContacts={testRoom ? testContacts : []}
          compare={compare && testRoom ? () => compare(testMembers[0].id) : undefined}
        />
      )}
      {!testPeer && showFind && data && (
        <FindInChat
          form={form}
          matches={finding ? [] : (results.data?.items ?? [])}
          error={results.error}
          searching={finding}
          close={closeFind}
          jump={jump}
          members={memberMap}
        />
      )}
      {unavailable && (
        <p role="alert">
          {unavailable}{" "}
          <Button size="sm" variant="outline" onClick={refreshAll}>
            Retry
          </Button>
        </p>
      )}
      <div className="im-history">
        {!data ? (
          <div className="im-placeholder" role="status" aria-label="Opening conversation">
            <i />
            <i />
            <i />
          </div>
        ) : (
          <>
            <div
              ref={viewport}
              className="im-scroll"
              role="log"
              aria-label="Conversation history"
              aria-live="polite"
              aria-relevant="additions"
              onScroll={(e) => {
                const el = e.currentTarget;
                keepPosition(el);
                if (
                  el.scrollTop < 55 &&
                  el.scrollHeight > el.clientHeight + 120 &&
                  data.earlier &&
                  !loadingEarlier.current &&
                  !form.pending &&
                  !highlight
                )
                  form.invoke("earlier");
              }}
            >
              <div className="im-stream">
                {data.earlier && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="im-page"
                    disabled={form.pending}
                    onClick={() => form.invoke("earlier")}
                  >
                    <ArrowUp />
                    Earlier messages
                  </Button>
                )}
                {data.items.map((m, index) => (
                  <Fragment key={m.id}>
                    {m.seq === unreadAt && m.senderId !== userId && (
                      <div className="im-unread">New messages</div>
                    )}
                    <MessageRow
                      visibleMessages={visibleMessages}
                      checked={selection?.items.has(m.id)}
                      select={toggle}
                      editRef={editableId === m.id ? editLast : undefined}
                      group={room.kind === "group"}
                      testSender={testContacts.some((t) => t.id === m.senderId)}
                      grouped={Boolean(
                        index &&
                        m.seq !== unreadAt &&
                        !m.removed &&
                        !m.editedAt &&
                        !data.items[index - 1].removed &&
                        m.senderId === data.items[index - 1].senderId &&
                        m.identity === data.items[index - 1].identity &&
                        !m.agent &&
                        !data.items[index - 1].agent &&
                        sameDay(m.sentAt, data.items[index - 1].sentAt) &&
                        m.sentAt - data.items[index - 1].sentAt < 180000,
                      )}
                      roomId={id}
                      testContact={testPeer?.id}
                      message={m}
                      mine={m.senderId === userId}
                      highlight={highlight === m.seq}
                      quoteAuthor={m.reply ? memberMap.get(m.reply.senderId) : undefined}
                      peers={others.length}
                      readCount={
                        m.senderId === userId ? others.filter((person) => person.readSeq >= m.seq).length : 0
                      }
                      refresh={refreshAll}
                      quote={quote}
                      jump={jump}
                    />
                  </Fragment>
                ))}
                {!data.later &&
                  outbox.items.map((item) => <PendingMessage key={item.clientId} item={item} box={outbox} />)}
                {data.later && last && (
                  <Button
                    className="im-page"
                    size="sm"
                    variant="outline"
                    disabled={form.pending}
                    onClick={() => jump(last + 1)}
                  >
                    <ArrowDown />
                    Newer messages
                  </Button>
                )}
              </div>
            </div>
            {(data.later || !atEnd) && (
              <Button
                className="im-latest"
                size="sm"
                variant="outline"
                disabled={form.pending}
                onClick={() => {
                  if (!data.later && viewport.current)
                    viewport.current.scrollTop = viewport.current.scrollHeight;
                  else form.invoke("latest");
                }}
              >
                <ArrowDown />
                {room.unread > 0 ? room.unread + " new" : "Latest"}
              </Button>
            )}
          </>
        )}
      </div>
      {selection && (
        <div className="im-selection-bar" role="group" aria-label="Selected messages">
          {selection.warning && <p role="alert">{selection.warning}</p>}
          <Button variant="ghost" size="sm" onClick={cancel}>Cancel</Button>
          <span role="status">{selection.items.size} selected</span>
          <Button size="sm" disabled={!selection.items.size} onClick={apply}>
            <Sparkles /> Reference in assistant
          </Button>
        </div>
      )}
      <div className="im-compose-area" hidden={Boolean(selection)}>
        {((form.error && !unavailable) || fileError) && <p role="alert">{fileError || form.error}</p>}
        <form
          className="im-composer"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          {waiting && (
            <div className="im-reference" role="status">
              <span>Sending when this chat opens…</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                aria-label="Cancel pending send"
                onClick={() => {
                  setWaiting(undefined);
                  composer.current?.focus();
                }}
              >
                Cancel
              </Button>
            </div>
          )}
          {replyId && (
            <div className="im-reference">
              <span>
                Replying to{" "}
                {parent
                  ? agentName(parent.agent) && parent.identity === "agent"
                    ? agentName(parent.agent)
                    : parent.senderName
                  : "a message"}
              </span>
              <small>
                {parent?.removed ? "Recalled" : parent?.body || parent?.attachment?.name || replyId}
              </small>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Cancel reply"
                disabled={!available}
                onClick={() => form.change({ replyTo: "" })}
              >
                <X />
              </Button>
            </div>
          )}
          {file && (
            <div className="im-reference">
              <ImageAttachment file={file} />
              <FileText size={15} />
              <span>{file.name}</span>
              <small>{displaySize(file.size)}</small>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label="Remove attachment"
                disabled={!available}
                onClick={() => setFile(undefined)}
              >
                <X />
              </Button>
            </div>
          )}
          <div className="im-tools">
            <EmojiButton disabled={!available} insert={typeEmoji} />
            <Input
              type="file"
              className="hidden"
              hidden
              tabIndex={-1}
              ref={uploadControl}
              aria-label="Attach a file"
              disabled={!available}
              onChange={(e) => {
                choose(e.target.files);
                e.target.value = "";
              }}
            />
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Attach file"
              title="Attach a file up to 10 MB"
              disabled={!available}
              onClick={() => uploadControl.current?.click()}
            >
              <Paperclip />
            </Button>
          <InlineComposer
            ref={composer}
            label={testPeer ? "Message as " + testPeer.displayName : "Message"}
            placeholder={testPeer ? "Reply as " + testPeer.displayName : "Message " + room.name}
            maxLength={form.view.params.properties.body.maxLength}
            value={{ body, references }}
            change={next => {
              setReferences(next.references);
              form.change({ body: next.body });
            }}
            disabled={form.pending || blocked}
            onPaste={(event: ClipboardEvent<HTMLElement>) => {
              if (event.clipboardData.files.length) {
                event.preventDefault();
                choose(event.clipboardData.files);
              }
            }}
            onKeyDown={(event: KeyboardEvent<HTMLElement>) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter" && !event.shiftKey && !event.altKey) {
                event.preventDefault();
                if (!event.repeat) submit();
              } else if (event.key === "Escape" && waiting) setWaiting(undefined);
              else if (event.key === "Escape" && replyId) form.change({ replyTo: "" });
              else if (event.key === "Escape" && showFind) closeFind();
              else if (event.key === "ArrowUp" && !dirty && !replyId && !event.altKey && !event.shiftKey) {
                if (editLast.current) {
                  event.preventDefault();
                  editLast.current();
                }
              }
            }}
          />
            {!testPeer && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  aria-label="Reference in assistant"
                  title="Reference in assistant"
                  disabled={!data || room.id !== data.id}
                  render={<Button type="button" variant="ghost" size="icon-sm" />}
                >
                  <Sparkles />
                </DropdownMenuTrigger>
                <DropdownMenuContent side="top" align="end" className="im-menu">
                  <DropdownMenuItem disabled={!data?.items.some(m => !m.removed)} onClick={start}>
                    <ListChecks /> Select messages
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={referenceChat}>
                    <MessagesSquare /> Reference this chat
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            {body.length > 15500 && <span>{body.length} / 16000</span>}
            <Button
              type="submit"
              className="im-send"
              size="icon"
              aria-label="Send"
              title="Send (Enter)"
              disabled={!dirty || preparing || blocked || form.pending || Boolean(waiting || unavailable)}
            >
              <SendHorizontal />
            </Button>
          </div>
        </form>
      </div>
    </section>
  );
}
