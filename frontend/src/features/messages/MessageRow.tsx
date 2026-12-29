import { memo, useImperativeHandle, useRef, useState, type Ref } from "react";
import { ContextMenu } from "@base-ui/react/context-menu";
import { Link, useLocation } from "react-router-dom";
import {
  ArrowUpRight,
  Bot,
  Check,
  CheckCheck,
  Copy,
  Download,
  Ellipsis,
  FileText,
  Link2,
  ListChecks,
  Pencil,
  Reply,
  SmilePlus,
  Sparkles,
  Undo2,
} from "lucide-react";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { trimMessage, type MessageText } from "@/components/office-references/model";
import { InlineBody } from "@/components/office-references/InlineBody";
import { ReferencePreviews } from "@/components/office-references/preview";
import { InlineComposer } from "@/components/office-references/InlineComposer";
import { useChatDraft } from "@/features/chat/draft-context";
import { Checkbox } from "@/components/omni/field-controls";
import { MAX_OBJECTS, objectDocument } from "@/features/chat/semantic-objects";
import { messageObject, selectedMessages } from "./objects";
import { avatarFor } from "./avatars";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import { useAction } from "@/lib/api";
import {
  address,
  agentName,
  chatUrl,
  displaySize,
  sameDay,
  type Message,
  reactions,
  type Reaction,
  time,
  write,
} from "./model";
import { roomPage } from "./schema";
import { ChatMenuPopup } from "./ChatMenu";
import { ImageAttachment } from "./ImageAttachment";

type RowProps = {
  checked?: boolean;
  select: (message: Message, extend?: boolean) => void;
  visibleMessages: { current: readonly Message[] };
  roomId: string;
  testContact?: string;
  message: Message;
  group: boolean;
  grouped: boolean;
  testSender: boolean;
  editRef?: Ref<() => void>;
  mine: boolean;
  quoteAuthor?: string;
  highlight: boolean;
  readCount: number;
  peers: number;
  refresh: () => void;
  quote: (row: Message) => void;
  jump: (seq: number) => void;
};
export const MessageRow = memo(function MessageRow({
  checked,
  select,
  visibleMessages,
  roomId,
  testContact,
  message: m,
  group,
  grouped,
  testSender,
  editRef,
  mine,
  quoteAuthor,
  highlight,
  readCount,
  peers,
  refresh,
  quote,
  jump,
}: RowProps) {
  const { hash } = useLocation();
  const task = useAction();
  const { insert } = useChatDraft();
  const [panel, setPanel] = useState<"edit" | "recall">();
  const [picker, setPicker] = useState(false);
  const [draft, setDraft] = useState<MessageText & { revision: number }>({ body: "", revision: 0 });
  const [copied, setCopied] = useState(false);
  const swipe = useRef<{ x: number; y: number }>(undefined);
  const path = address(roomId) + "/items/" + m.id;
  const canModify = mine && !m.removed;
  const robot = m.identity === "agent";
  const name = agentName(m.agent);
  const session =
    m.agent && m.threadId && mine
      ? chatUrl(roomId) + "?at=" + m.seq + "#" + new URLSearchParams({ agent: m.agent, thread: m.threadId })
      : undefined;
  const actor = robot ? name : m.senderName;
  const selecting = checked !== undefined;
  const shift = useRef(false);
  const row = useRef<HTMLElement>(null);
  const excerpts = useRef<ReturnType<typeof selectedMessages>>(undefined);
  function capture() {
    excerpts.current = selectedMessages(row.current,visibleMessages.current,m);
  }
  function reference() {
    const selection = excerpts.current;
    excerpts.current = undefined;
    void task.run(async () => {
      if (!selection) {
        insert(objectDocument(messageObject(roomId,m)));
        return;
      }
      if (selection.length > MAX_OBJECTS) throw new Error("Select up to " + MAX_OBJECTS + " messages at once.");
      const [first,...rest] = selection.map(({message,range})=>{
        if (!visibleMessages.current.some(item=>item.id===message.id && item.revision===message.revision && !item.removed))
          throw new Error("A selected message changed. Select the passage again.");
        return messageObject(roomId,message,range);
      });
      if(!first)throw new Error("Select the message text again.");
      insert(objectDocument(first,...rest));
    });
  }
  function react(reaction: Reaction) {
    setPicker(false);
    void task.run(async () => {
      const active = !m.reactions.some((item) => item.reaction === reaction && item.mine);
      await write(path + "/reaction", { reaction, active }, "PUT", testContact);
      refresh();
    });
  }
  function copy(value: string) {
    void task.run(async () => {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  }
  function open(action: "edit" | "recall") {
    setDraft({ body: m.body, references: m.references, revision: m.revision });
    setPanel(action);
  }
  useImperativeHandle(editRef, () => () => open("edit"), [m]);
  const actions = (
    <>
      {!testContact && !m.removed && (
        <DropdownMenuItem onClick={reference}>
          <Sparkles />
          Reference in assistant
        </DropdownMenuItem>
      )}
      {!testContact && !m.removed && (
        <DropdownMenuItem onClick={() => select(m)}>
          <ListChecks />
          Select messages
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => quote(m)}>
        <Reply />
        Reply
      </DropdownMenuItem>
      {m.body && (
        <DropdownMenuItem onClick={() => copy(m.body)}>
          <Copy />
          Copy text
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onClick={() => copy(window.location.origin + chatUrl(roomId) + "?at=" + m.seq)}>
        <Link2 />
        Copy link
      </DropdownMenuItem>
      {canModify && (
        <DropdownMenuItem onClick={() => open("edit")}>
          <Pencil />
          Edit
        </DropdownMenuItem>
      )}
      {canModify && (
        <DropdownMenuItem variant="destructive" onClick={() => open("recall")}>
          <Undo2 />
          Recall
        </DropdownMenuItem>
      )}
    </>
  );
  return (
    <article
      ref={row}
      onContextMenuCapture={!selecting ? capture : undefined}
      data-selecting={selecting || undefined}
      data-checked={checked || undefined}
      onClick={selecting && !m.removed ? e => {
        // React also bubbles menu clicks from the portal. The menu action
        // already checked its own row when entering selection mode.
        if (e.currentTarget.contains(e.target as Node) && !(e.target as Element).closest("input"))
          select(m, e.shiftKey);
      } : undefined}
      data-grouped={grouped}
      className="im-row"
      data-seq={m.seq}
      data-mine={mine}
      data-highlight={highlight}
      aria-label={actor + ", " + time(m.sentAt)}
    >
      {selecting && !m.removed && (
        <Checkbox
          className="im-mark"
          aria-label={"Select message from " + actor + " · " + (m.body || m.attachment?.name || "Attachment").slice(0, 64)}
          checked={checked}
          onClick={event => { shift.current = event.shiftKey; }}
          onChange={() => select(m, shift.current)}
        />
      )}
      <div className="im-line" inert={selecting}>
        {testSender ? (
          <span className="im-sender" title={m.senderName}>
            <PersonAvatar name={m.senderName} src={avatarFor(m.senderId, m.avatarUrl)} size={34} />
          </span>
        ) : (
          <Link
            to={"/people/" + encodeURIComponent(m.senderId) + hash}
            className="im-sender"
            title={"View " + m.senderName}
          >
            {robot ? (
              <span className="im-bot-icon">
                <Bot size={21} />
              </span>
            ) : (
              <PersonAvatar name={m.senderName} src={m.avatarUrl} size={34} />
            )}
          </Link>
        )}
        <div className="im-content">
          {((group && !mine) || m.agent || (m.editedAt && !m.removed)) && (
            <div className="im-byline">
              {((group && !mine) || m.agent) && <strong>{actor}</strong>}
              {m.agent && (
                <span className="im-provenance">{robot ? "for " + m.senderName : "via " + name}</span>
              )}
              {m.editedAt && !m.removed && <small>edited</small>}
            </div>
          )}
          {m.removed ? (
            <p className="im-recalled">Message recalled</p>
          ) : (
            <ContextMenu.Root>
              <ContextMenu.Trigger
                className="im-bubble"
                data-agent={robot}
                tabIndex={0}
                onPointerDown={(event) => {
                  if (
                    event.pointerType !== "touch" ||
                    !event.isPrimary ||
                    (event.target as HTMLElement).closest("a,button")
                  )
                    return;
                  swipe.current = { x: event.clientX, y: event.clientY };
                }}
                onPointerMove={(event) => {
                  if (!swipe.current) return;
                  const dy = Math.abs(event.clientY - swipe.current.y);
                  const dx = event.clientX - swipe.current.x;
                  if (dy > 32) swipe.current = undefined;
                  else if (Math.abs(dx) > 12) {
                    event.currentTarget.style.translate = Math.max(-40, Math.min(dx * 0.6, 40)) + "px";
                    return;
                  }
                  event.currentTarget.style.translate = "";
                }}
                onPointerCancel={(event) => {
                  swipe.current = undefined;
                  event.currentTarget.style.translate = "";
                }}
                onPointerUp={(event) => {
                  const start = swipe.current;
                  swipe.current = undefined;
                  event.currentTarget.style.translate = "";
                  if (!start) return;
                  const dx = Math.abs(event.clientX - start.x);
                  if (dx > 55 && Math.abs(event.clientY - start.y) < 32) {
                    event.preventDefault();
                    quote(m);
                  } else if (dx < 8) event.currentTarget.focus({ preventScroll: true });
                }}
              >
                {m.reply && (
                  <Button
                    variant="ghost"
                    className="im-quote"
                    title="Jump to original message"
                    onClick={() => jump(m.reply!.seq)}
                  >
                    <strong>
                      {m.reply.identity === "agent" ? agentName(m.reply.agent) : quoteAuthor || "Message"}
                    </strong>
                    <span>{m.reply.removed ? "Message recalled" : m.reply.body}</span>
                  </Button>
                )}
                {m.body && <InlineBody message={m} />}
                {m.attachment && <ImageAttachment file={m.attachment} path={path + "/file"} />}
                {m.attachment && (
                  <a className="im-download" href={path + "/file"} download={m.attachment.name}>
                    <FileText size={22} />
                    <span>
                      <strong>{m.attachment.name}</strong>
                      <small>{displaySize(m.attachment.size)}</small>
                    </span>
                    <Download size={15} />
                  </a>
                )}
              </ContextMenu.Trigger>
              <ChatMenuPopup>{actions}</ChatMenuPopup>
            </ContextMenu.Root>
          )}
          {!m.removed && (m.reactions.length > 0 || session || copied) && (
            <div className="im-footer">
              {m.reactions.map((item) => (
                <Button
                  key={item.reaction}
                  variant="outline"
                  size="xs"
                  aria-label={item.reaction + " " + item.count}
                  disabled={task.pending}
                  aria-pressed={item.mine}
                  onClick={() => react(item.reaction)}
                >
                  {reactions[item.reaction]} {item.count}
                </Button>
              ))}
              {session && (
                <a
                  href={session}
                  className="im-session"
                  target="_blank"
                  rel="noopener noreferrer"
                  title={"Open the original " + name + " session"}
                >
                  <Sparkles size={12} />
                  {name} session
                  <ArrowUpRight size={12} />
                </a>
              )}
              {copied && (
                <span role="status">
                  <Check size={12} />
                  Copied
                </span>
              )}
            </div>
          )}
          {task.error && !panel && <p role="alert">{task.error}</p>}
        </div>
        <div className="im-quick" role="group" aria-label="Message actions">
          <div className="im-message-info">
            <time dateTime={new Date(m.sentAt).toISOString()} title={new Date(m.sentAt).toLocaleString()}>
              {!sameDay(Date.now(), m.sentAt) && time(m.sentAt, true) + " · "}
              {time(m.sentAt)}
            </time>
            {mine && !m.removed && readCount > 0 && (
              <span className="im-receipt" title={readCount + " of " + peers + " read"}>
                <CheckCheck size={13} />
                {readCount === peers ? "Read" : readCount + " read"}
              </span>
            )}
          </div>
          {!m.removed && (
            <>
              <Popover open={picker} onOpenChange={setPicker}>
                <PopoverTrigger
                  aria-label="React"
                  title="React"
                  render={<Button size="icon-sm" variant="ghost" />}
                >
                  <SmilePlus />
                </PopoverTrigger>
                <PopoverContent side="top" className="im-reactions" aria-label="Reactions">
                  {Object.entries(reactions).map(([key, emoji]) => (
                    <Button
                      key={key}
                      variant="ghost"
                      size="icon"
                      aria-label={key}
                      title={key}
                      disabled={task.pending}
                      aria-pressed={m.reactions.some((item) => item.reaction === key && item.mine)}
                      onClick={() => react(key as Reaction)}
                    >
                      {emoji}
                    </Button>
                  ))}
                </PopoverContent>
              </Popover>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={() => quote(m)}
                title="Reply"
                aria-label="Reply"
              >
                <Reply />
              </Button>
              {!testContact && (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  title="Reference in assistant"
                  aria-label="Reference in assistant"
                  onPointerDownCapture={capture}
                  onKeyDownCapture={event => { if (["Enter", " "].includes(event.key)) capture(); }}
                  onClick={reference}
                >
                  <Sparkles />
                </Button>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger
                  onPointerDownCapture={capture}
                  onKeyDownCapture={event => { if (["Enter"," ","ArrowDown"].includes(event.key)) capture(); }}
                  aria-label="More actions"
                  title="More actions"
                  render={<Button variant="ghost" size="icon-sm" />}
                >
                  <Ellipsis />
                </DropdownMenuTrigger>
                <DropdownMenuContent align={mine ? "end" : "start"} className="im-menu">
                  {actions}
                </DropdownMenuContent>
              </DropdownMenu>
            </>
          )}
        </div>
      </div>
      {canModify && panel && (
        <Dialog
          open
          onOpenChange={(value: boolean) => {
            if (!value && !task.pending) setPanel(undefined);
          }}
        >
          <DialogContent className="im-dialog">
            <DialogHeader className="">
              <DialogTitle className="">
                {panel === "recall" ? "Recall this message?" : "Edit message"}
              </DialogTitle>
              <DialogDescription className="">
                {panel === "recall"
                  ? "This removes the message and any attachment for everyone."
                  : "Changes will be visible to everyone in this chat."}
              </DialogDescription>
            </DialogHeader>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void task.run(async () => {
                  await write(
                    path,
                    {
                      ...(panel === "recall" ? { body: "" } : trimMessage(draft)),
                      remove: panel === "recall",
                      expectedRevision: draft.revision,
                    },
                    "PUT",
                    testContact,
                  );
                  setPanel(undefined);
                  refresh();
                });
              }}
            >
              {panel === "edit" ? (
                <ReferencePreviews>
                  <InlineComposer
                    label="Message"
                    maxLength={roomPage.views.main.params.properties.body.maxLength}
                    value={draft}
                    change={next => setDraft({ ...next, revision: draft.revision })}
                    disabled={task.pending}
                    autoFocus
                  />
                </ReferencePreviews>
              ) : (
                <p className="im-preview">{draft.body || m.attachment?.name}</p>
              )}
              {task.error && <p role="alert">{task.error}</p>}
              <DialogFooter className="">
                <Button
                  type="button"
                  variant="outline"
                  disabled={task.pending}
                  onClick={() => setPanel(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant={panel === "recall" ? "destructive" : "default"}
                  disabled={task.pending || (panel === "edit" && !draft.body.trim())}
                >
                  {panel === "recall" ? "Recall" : "Save changes"}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </article>
  );
});
