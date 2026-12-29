import { useInlinePicker } from "@/components/office-references/useInlinePicker";
import { triggerAfter, trimMessage, type InlineSpan } from "@/components/office-references/model";
import { useSemanticObject } from "@/features/chat/object-context";
import { useChatDraft } from "@/features/chat/draft-context";
import { clip, objectDocument, objectPath } from "@/features/chat/semantic-objects";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router-dom";
import { BubbleMenu, FloatingMenu } from "@tiptap/react/menus";
import { EditorContent, useEditor } from "@tiptap/react";
import {
  Archive,
  Plus,
  ArrowLeft,
  Check,
  CloudCheck,
  CloudOff,
  Download,
  Ellipsis,
  Eye,
  History,
  ListTree,
  LoaderCircle,
  MessageSquare,
  Sparkles,
  Pencil,
  Printer,
  Share2,
  TextCursorInput,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type RegisteredPerson } from "@/components/omni/people-source";
import { useAction, useApi, send } from "@/lib/api";
import { useDocsIntent, useDocsVisit } from "@/lib/docs-navigation";
import { useOfficeDraft } from "@/lib/office-draft";
import { useOfficeConnection, useOfficeEvents } from "@/lib/office-events";
import { usePageForm, type FormController } from "@/lib/pages/use-form";
import { DocumentSync, recoveredDocuments } from "./collaboration";
import { forgetInput, takeOpening, type FirstInput } from "./opening";
import { captureTarget, trackTrigger, draftKey, useCommentMarks, type Draft, type CommentTarget } from "./annotations";
import {
  acceptFirstInput,
  commentQuote,
  editorText,
  documentExcerpt,
  editSelection,
  formatBlock,
  extensions,
  headings,
  reconcileCaret,
  selection,
} from "./editor";
import { slashTarget, type SlashTarget, type Style } from "./BlockMenu";
import { useLinkedEditor } from "./LinkedEditor";
import { createBook } from "../sheets/store";
import { InsertBlock } from "./BlockPicker";
import { OpenLinkedBlock,previewBlocks,insertBlock,removeBlock, type BlockKind } from "./blocks";
import { SelectionTools, Toolbar } from "./toolbar";
import {
  Avatar,
  CommentsPanel,
  CommentForm,
  CopyLink,
  DocField,
  HistoryPanel,
  PanelHeader,
  SharePanel,
  type Modal,
  type Panel,
} from "./panels";
import { docPage, textStyles } from "./schema";
import { usePresence } from "./presence";
import {
  download,
  errorMessage,
  write,
  type Comment,
  type Receipt,
  type Result,
  type Version,
} from "./network";

const dialogCopy: Record<Modal, [string, string]> = {
  share: ["Share document", "Only people listed here can open this link."],
  rename: ["Rename document", "The link and version history will stay the same."],
  edit: ["Insert or replace text", "Find matches a single occurrence within one line."],
  replace: [
    "Replace the entire document?",
    "This will replace all content and formatting. You can restore an earlier version from history.",
  ],
  link: ["Insert link", "Add a web, email or telephone link."],
  archive: ["Archive document?", "Collaborators will lose access until you reopen it from your archive."],
  restore: [
    "Restore this version?",
    "This will restore the title and content as a new version. The existing history will be kept.",
  ],
  discard: [
    "Discard unsaved edits?",
    "Only changes saved on the server will remain. Download a copy of your draft first if you need it.",
  ],
};

const noComments: Comment[] = [];

function ReadyDocument({ sync, userId, reload, input }: { sync: DocumentSync; userId: string; reload: () => void; input?: FirstInput }) {
  const state = useSyncExternalStore(sync.subscribe, sync.snapshot);
  const { info, dirty, blocked } = state;
  const { hash, state: route } = useLocation();
  const intent = useDocsIntent();
  const connection = useOfficeConnection();
  const peers = usePresence(sync, !info.archived && !blocked && info.members.length > 1);
  const editorExtensions = useMemo(() => extensions(sync, userId), [sync, userId]);
  const { editorProps, begin, picker } = useInlinePicker(trackTrigger);
  const [slash,setSlash]=useState<SlashTarget>();
  const editor = useEditor(
    {
      extensions: editorExtensions,
      editable: sync.editable,
      autofocus: !input && route?.created && sync.editable ? "start" : false,
      shouldRerenderOnTransaction: false,
      editorProps: {
        ...editorProps,
        handleTextInput(view,from,to,text){
          if(text==="/" && from===to && view.editable && !view.composing){
            const pos=view.state.doc.resolve(from);
            if(["heading","paragraph"].includes(pos.parent.type.name) && (pos.parentOffset===0 || /\s$/.test(pos.nodeBefore?.text??""))){
              setSlash(slashTarget(view,from));
              return true;
            }
          }
          return editorProps.handleTextInput(view,from,to,text);
        },
        attributes: { class: "docs-prose", "aria-label": "Document content", spellcheck: "true" },
      },
    },
    [sync],
  );
  const linked=useLinkedEditor(editor,userId);
  const [unmerged, setUnmerged] = useState(false);
  const { insert } = useChatDraft();
  const currentDocument = useSemanticObject(() => {
    if (!editor || editor.isDestroyed || blocked || unmerged) return null;
    const {id,title,revision} = info;
    const source = documentExcerpt(editor);
    const preview = clip(source.text,1000);
    const document = objectPath("document",id);
    const selected = source.selected && source.text.length > 0;
    const path = selected ? document+"#text="+source.start+","+(source.start+Array.from(source.text).length) : document;
    return {type:"document",path,name:title,title,revision,text:preview.text};
  });
  const transferred = useRef(false);
  useLayoutEffect(() => {
    if (!editor || !input || transferred.current) return;
    transferred.current = true;
    if (!sync.editable || !acceptFirstInput(editor, input)) {
      setUnmerged(Boolean(input.text));
      return;
    }
    if (input.start === input.end && input.text[input.start - 1] === "@" &&
        triggerAfter(input.text.slice(0, input.start - 1)))
      begin(editor.view, editor.state.selection.from - 1);
    // The instant-create textarea may have accepted a slash before Tiptap mounted.
    const prefix=input.text.slice(0,input.start);
    const slashInput=input.start===input.end && prefix.match(/(?:^|\s)\/([a-zA-Z0-9]{0,60})$/);
    if(slashInput){
      const to=editor.state.selection.from, from=to-slashInput[1].length-1;
      editor.commands.deleteRange({from,to});
      setSlash(slashTarget(editor.view,from,slashInput[1]));
    }
    // A retry can succeed after the first flush failed while IndexedDB
    // was unavailable. Wait for either durable storage or a clean replica.
    const clear = () => {
      stop();
      forgetInput(userId, input.key);
    };
    const stop = sync.subscribe(() => {
      if (!sync.snapshot().dirty && !sync.snapshot().superseded) clear();
    });
    void sync.journaled().then((safe) => { if (safe) clear(); });
    void sync.flush().catch(() => {});
    return stop;
  }, [editor, sync, userId, input, begin]);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const [menu, setMenu] = useState(false);
  const [outline, setOutline] = useState<ReturnType<typeof headings>>([]);
  const [before, setBefore] = useState<number[]>([]);
  const [quote, setQuote] = useState("");
  const [inlineTarget, setInlineTarget] = useState<CommentTarget | null>(null);
  const [commentRefs, setCommentRefs] = useState<InlineSpan[]>();
  const [commentAnchor, setCommentAnchor] = useState<CommentTarget | null>(null);
  const [activeComment, setActiveComment] = useState<string | null>(null);
  const [drafts, setDrafts] = useState(new Map<string, Draft>());
  const [scrollTarget, setScrollTarget] = useState<HTMLDivElement | null>(null);
  const menuOptions = useMemo(
    () => ({
      // Tiptap mounts the bubble as absolute before its first measurement.
      // Keep the same offset parent on the first selection and every update.
      strategy: "absolute" as const,
      placement: "bottom-start" as const,
      flip: { padding: 18, boundary: scrollTarget ?? undefined },
      // A selection may span more than a viewport. Keep the controls reachable
      // at the nearest edge, including while scrolling with a draft focused.
      shift: { padding: 18, crossAxis: true, boundary: scrollTarget ?? undefined },
      hide: inlineTarget ? false : { boundary: scrollTarget ?? undefined },
      offset: 9,
      scrollTarget: scrollTarget ?? undefined,
    }),
    [scrollTarget, inlineTarget],
  );
  // One page action owns the active comment. Keep drafts from other quotes
  // local to this document and out of both the CRDT and the agent's input.
  function switchComment(next: CommentTarget | null) {
    const saved = new Map(drafts);
    const body = String(form.values.comment || "");
    const current = inlineTarget ?? commentAnchor ?? { quote };
    if (body.trim()) saved.set(draftKey(current), { target: current, body, references: commentRefs });
    const key = next ? draftKey(next) : null;
    setCommentRefs(key === null ? undefined : saved.get(key)?.references);
    form.change({ comment: key === null ? "" : (saved.get(key)?.body ?? "") });
    if (key !== null) saved.delete(key);
    setDrafts(saved);
    setCommentAnchor(null);
    setInlineTarget(null);
  }
  const commentSelection = () => {
    if (!editor || !sync.editable || form.pending) return;
    const selected = commentQuote(editor, true);
    if (!selected.trim()) return;
    const target = captureTarget(editor, info.generation, selected);
    switchComment(target);
    setPanel(null);
    setInlineTarget(target);
    editor.commands.setMeta("commentSelection", "show");
  };
  useEffect(() => {
    if (inlineTarget === null || !editor) return;
    const frame = requestAnimationFrame(() => {
      if (!editor.isDestroyed) {
        editor.commands.setMeta("commentSelection", "updatePosition");
        scrollTarget
          ?.querySelector<HTMLElement>('.docs-selection [role="textbox"], .docs-selection textarea')
          ?.focus({ preventScroll: true });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [inlineTarget, editor, scrollTarget]);
  const dismissComment = (save: boolean) => {
    if (save) switchComment(null);
    else {
      setInlineTarget(null);
      setCommentAnchor(null);
      setCommentRefs(undefined);
      form.change({ comment: "" });
    }
    editor?.commands.focus(undefined, { scrollIntoView: false });
  };
  const dialogTrigger = useRef<HTMLButtonElement>(null);
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const reviewed = useRef(info);
  const localAction = useAction();
  const people = useApi<RegisteredPerson[]>(
    info.role === "owner" && !info.archived ? "/api/evaluators" : null,
  );
  const showComments = panel === "comments" || info.commentCount > 0;
  const comments = useApi<{ items: Comment[] }>(showComments && !blocked ? sync.path + "/comments" : null);
  const located = useCommentMarks(
    editor,
    info.generation,
    showComments && !blocked ? comments.data?.items : noComments,
    activeComment,
    inlineTarget,
  );
  useEffect(() => {
    if (!activeComment || !comments.data || panel !== "comments") return;
    const card = scrollTarget?.parentElement?.querySelector(`[data-comment-id="${activeComment}"]`);
    card?.scrollIntoView({ block: "nearest" });
  }, [activeComment, panel, comments.data, scrollTarget]);
  const history = useApi<Result<Version>>(
    panel === "history"
      ? sync.path + "/versions" + (before.length ? "?before=" + before[before.length - 1] : "")
      : null,
  );
  const pendingComment = useRef<{ payload: string; id: string } | undefined>(undefined);
  const peopleOptions = useMemo(
    () =>
      (people.data ?? []).map((person) => ({
        value: person.id,
        label: person.displayName + " · " + person.email,
      })),
    [people.data],
  );

  useOfficeEvents("docs", (id) => {
    if (!id || id === info.id) sync.notify();
  });
  // The socket may already have announced its initial sync while the editor
  // chunk or local journal was loading. Catch up with deltas after mounting.
  useEffect(() => {
    if (connection === "online") sync.notify();
  }, [sync, connection]);
  useEffect(() => {
    if (dirty) void sync.flush().catch(() => {});
    const wake = () => {
      void sync.refresh().catch(() => {});
    };
    const save = () => {
      if (document.hidden) void sync.flush().catch(() => {});
    };
    window.addEventListener("online", wake);
    document.addEventListener("visibilitychange", save);
    return () => {
      window.removeEventListener("online", wake);
      document.removeEventListener("visibilitychange", save);
    };
  }, [sync]);
  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable !== sync.editable) editor.setEditable(sync.editable, false);
  }, [editor, sync, info.role, info.archived, blocked, state.superseded]);
  useEffect(() => {
    if (!editor) return;
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setOutline(headings(editor)), 200);
    };
    const chosen = () => setQuote(commentQuote(editor));
    update();
    chosen();
    editor.on("update", update).on("selectionUpdate", chosen);
    return () => {
      window.clearTimeout(timer);
      editor.off("update", update).off("selectionUpdate", chosen);
    };
  }, [editor]);
  useEffect(() => {
    if (showComments) comments.retry();
  }, [info.commentCount]);
  useEffect(() => {
    if (panel === "history" && !before.length) history.retry();
  }, [info.revision]);

  function show(name: Modal, trigger: HTMLButtonElement | null) {
    dialogTrigger.current = trigger;
    reviewed.current = info;
    setMenu(false);
    if (name === "rename") form.change({ title: info.title });
    else if (name === "link") form.change({ url: editor?.getAttributes("link").href ?? "" });
    else if (name === "share") form.change({ personId: null, role: "editor" });
    else form.change({});
    setModal(name);
  }

  function closeModal() {
    setModal(null);
    form.change({
      find: "",
      text: "",
      url: "",
      title: sync.snapshot().info.title,
      personId: null,
      role: "editor",
    });
  }

  function closePanel() {
    setPanel(null);
    panelTrigger.current?.focus();
  }
  function togglePanel(name: Panel, button: HTMLButtonElement) {
    if (inlineTarget !== null) {
      if (form.values.comment) setCommentAnchor(inlineTarget);
      setInlineTarget(null);
      editor?.commands.setMeta("commentSelection", "hide");
    }
    if (panel === name) {
      closePanel();
      return;
    }
    panelTrigger.current = button;
    if (name === "history") {
      setBefore([]);
      form.change({ version: 0 });
    }
    setPanel(name);
  }

  async function apply(kind: string, fields: Record<string, unknown> = {}) {
    await sync.flush();
    const latest = sync.snapshot().info;
    if (modal === "rename" && reviewed.current.title !== latest.title) {
      throw new Error("The title changed. Reopen Rename to review it.");
    }
    if (
      modal &&
      ["replace", "restore", "archive"].includes(modal) &&
      reviewed.current.revision !== latest.revision
    ) {
      throw new Error("This document changed. Review the latest version before continuing.");
    }
    const result = await write<Receipt>(sync.path, "PUT", {
      kind,
      expectedRevision: latest.revision,
      ...fields,
    });
    await sync.refresh();
    closeModal();
    if (kind === "archive" || kind === "restore") setPanel(null);
    return result;
  }

  async function format(kind: Parameters<typeof editSelection>[1], value = "") {
    if (!editor || !sync.editable) throw new Error("This document is view only.");
    editSelection(editor, kind, value);
    await sync.flush();
    closeModal();
    return sync.receipt;
  }

  const creating = useRef<{
    key: string;
    mutation: ReturnType<typeof crypto.randomUUID>;
    id?: string;
  } | null>(null);
  const form: FormController = usePageForm({
    page: docPage,
    // Formatting runs synchronously on the same Yjs queue as typing. A
    // pending flush must not lock the next human command. Agent submissions
    // still wait exclusively for the persisted receipt.
    queued: ["formatBlock"],
    view: "main",
    initial: { title: info.title },
    preparePatch: (patch, _current, invocation) => {
      if (invocation && commentRefs?.length && Object.hasOwn(patch, "comment"))
        throw new Error("Finish the open comment draft first.");
      return patch;
    },
    ready: Boolean(editor),
    error: blocked === "denied" ? "Document access is no longer available." : undefined,
    options: () => ({ people: peopleOptions }),
    loaded: () =>
      editor
        ? {
            document: {
              ...info,
              text: editorText(editor),
              synced: !dirty && !blocked,
              headings: headings(editor),
              blocks: previewBlocks(editor),
            },
            selection: {
              ...selection(editor),
              styles: Object.keys(textStyles).filter((name) =>
                /^h[1-4]$/.test(name)
                  ? editor.isActive("heading", { level: Number(name[1]) })
                  : name !== "clear" && editor.isActive(name === "checklist" ? "taskList" : name),
              ),
            },
            comments:
              comments.data?.items.map(({ id, name, quote, body, resolved }) => ({
                id,
                name,
                quote,
                body,
                resolved,
                located: located.has(id),
              })) ?? [],
            versions: history.data?.items ?? [],
          }
        : undefined,
    actions: {
      readBlock: (values, invocation) =>
        linked.invoke(false, values, invocation).finally(() => form.change({ blockParams: [] })),
      editBlock: (values, invocation) =>
        linked.invoke(true, values, invocation).finally(() => form.change({ blockParams: [] })),
      closeBlock: async () => linked.close(),
      createBlock: async (values) => {
        if (!editor || !sync.editable) throw Error("This document is view only.");
        const kind = values.blockKind,
          title = String(values.blockTitle).trim();
        if (!title || (kind !== "spreadsheet" && kind !== "taskList"))
          throw Error("Choose a spreadsheet or task list and enter a title.");
        if (previewBlocks(editor).length >= 100) throw Error("Use up to 100 previews per document.");
        const key = JSON.stringify([kind, title]);
        if (creating.current?.key !== key) creating.current = { key, mutation: crypto.randomUUID() };
        const request = creating.current;
        request.id ??= (
          kind === "spreadsheet"
            ? await createBook(title, undefined, request.mutation)
            : await send<{ id: string }>("/api/task-lists", "POST", { title, mutationId: request.mutation })
        ).id;
        await insertBlock(editor, { kind, sourceId: request.id }, info.id);
        creating.current = null;
        await sync.flush();
        return { sourceId: request.id, revision: sync.receipt.revision };
      },
      formatBlock: async (values, invocation) => {
        if (!editor || !sync.editable) throw Error("This document is view only.");
        formatBlock(
          editor,
          values.textStyle as Style,
          invocation?.assigned && !invocation.assigned.includes("styleTarget")
            ? ""
            : String(values.styleTarget),
        );
        await sync.flush();
        return sync.receipt;
      },
      insertBlock: async (values) => {
        if (!editor || !sync.editable) throw new Error("This document is view only.");
        await insertBlock(
          editor,
          { kind: values.blockKind as BlockKind, sourceId: String(values.sourceId) },
          info.id,
        );
        await sync.flush();
        return sync.receipt;
      },
      removeBlock: async (values) => {
        if (!editor || !sync.editable) throw new Error("This document is view only.");
        removeBlock(
          editor,
          { kind: values.blockKind as BlockKind, sourceId: String(values.sourceId) },
          Number(values.blockPosition),
        );
        await sync.flush();
        return sync.receipt;
      },
      rename: (values) => apply("rename", { title: values.title }),
      append: (values) => apply("append", { text: values.text }),
      replaceText: (values) => apply("replaceText", { text: values.text, find: values.find }),
      replaceSelection: (values) => format("replaceSelection", String(values.text)),
      replace: (values) => apply("replace", { text: values.text }),
      bold: () => format("bold"),
      heading: () => format("heading"),
      link: (values) => format("link", String(values.url)),
      archive: () => apply("archive"),
      reopen: () => apply("reopen"),
      restore: (values) => apply("restore", { version: values.version }),
      share: async (values) => {
        const current = sync.snapshot().info;
        const expectedAccessRevision =
          modal === "share" ? reviewed.current.accessRevision : current.accessRevision;
        if (!values.personId) throw new Error("Choose a person.");
        const result = await write<{ id: string; accessRevision: number; members: typeof info.members }>(
          sync.path + "/members",
          "PUT",
          { userId: values.personId, role: values.role, expectedAccessRevision },
        );
        await sync.refresh();
        reviewed.current = sync.snapshot().info;
        form.change({ personId: null, role: "editor" });
        return result;
      },
      comment: async (values) => {
        if (!editor || !String(values.comment).trim()) throw new Error("Enter a comment.");
        // Pin the exact text the author reviewed before any asynchronous merge.
        const target =
          inlineTarget ?? commentAnchor ?? captureTarget(editor, info.generation, commentQuote(editor));
        await sync.flush();
        const content = trimMessage({ body: String(values.comment), references: commentRefs });
        const payload = JSON.stringify([content, target]);
        if (pendingComment.current?.payload !== payload)
          pendingComment.current = { payload, id: crypto.randomUUID() };
        const result = await write<{ id: string }>(sync.path + "/comments", "POST", {
          operationId: pendingComment.current.id,
          ...content,
          ...target,
        });
        pendingComment.current = undefined;
        setCommentRefs(undefined);
        form.change({ comment: "" });
        setInlineTarget(null);
        setCommentAnchor(null);
        setActiveComment(result.id);
        editor.commands.setMeta("commentSelection", "hide");
        setPanel("comments");
        comments.retry();
        sync.notify();
        return result;
      },
    },
  });
  useOfficeDraft(dirty || Boolean(form.values.comment) || drafts.size > 0 || form.pending);
  useEffect(() => {
    if (state.superseded && !form.pending) reload();
  }, [state.superseded, form.pending, reload]);

  if (blocked === "denied")
    return (
      <div className="docs-empty" role="alert">
        <p>This document is no longer available to your account.</p>
        <Link to={{ pathname: "/docs", hash }}>Back to Docs</Link>
      </div>
    );
  if (!editor || state.superseded)
    return (
      <div className="docs-empty" role="status">
        Opening the latest version…
      </div>
    );

  const resolve = (item: Comment) =>
    void localAction.run(async () => {
      await write(sync.path + "/comments/" + item.id, "PUT", { resolved: !item.resolved });
      comments.retry();
      sync.notify();
    });
  const exportText = () => download(info.title + ".txt", info.title + "\n\n" + editorText(editor));
  const exportHtml = () => {
    const title = document.createElement("h1");
    title.textContent = info.title;
    download(
      info.title + ".html",
      '<!doctype html><meta charset="utf-8"><style>body{max-width:48rem;line-height:1.65;margin:3rem auto;font-family:system-ui}table{border-collapse:collapse}td,th{padding:6px;border:1px solid #aaa}pre{white-space:pre-wrap}</style>' +
        title.outerHTML +
        editor.getHTML(),
      "text/html;charset=utf-8",
    );
  };
  const inputText = String(form.values.text);
  return (
    <div
      className="docs-app docs-editor"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !modal && panel && !menu && !event.defaultPrevented) closePanel();
        if ((event.metaKey || event.ctrlKey) && event.key === "s") {
          event.preventDefault();
          void sync.flush().catch(() => {});
        }
      }}
    >
      {linked.binding}
      {linked.dialog}
      <div className="docs-document-bar">
        <Link
          className="docs-back"
          {...intent?.("/docs")}
          aria-label="Back to documents"
          title="Back to documents"
          to={{ pathname: "/docs", hash }}
        >
          <ArrowLeft size={17} />
        </Link>
        <span className="docs-save" role="status" data-pending={dirty}>
          {blocked ? (
            <>
              <CloudOff />
              Unsaved
            </>
          ) : info.archived ? (
            <>
              <Archive />
              Archived
            </>
          ) : connection === "offline" ? (
            <>
              <CloudOff />
              Offline
            </>
          ) : state.error ? (
            <>
              <CloudOff />
              Retrying
            </>
          ) : dirty ? (
            <>
              <LoaderCircle className="animate-spin" />
              Saving…
            </>
          ) : info.role === "viewer" ? (
            <>
              <Eye />
              View only
            </>
          ) : (
            <>
              <CloudCheck />
              Saved
            </>
          )}
        </span>
        <span className="docs-current-title truncate text-sm font-semibold">{info.title}</span>
        <div className="docs-spacer" />
        {peers.length > 0 && (
          <div className="docs-peers" aria-label="Also here">
            {peers.slice(0, 4).map((p) => (
              <Avatar key={p.clientId} userId={p.userId} name={p.name} />
            ))}
            {peers.length > 4 && <span>+{peers.length - 4}</span>}
          </div>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          title="Outline"
          aria-label="Outline"
          aria-pressed={panel === "outline"}
          onClick={(e) => togglePanel("outline", e.currentTarget)}
        >
          <ListTree />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Comments"
          title="Comments"
          aria-pressed={panel === "comments"}
          onClick={(e) => togglePanel("comments", e.currentTarget)}
        >
          <MessageSquare />
          {info.commentCount || null}
          {drafts.size > 0 && <span className="docs-draft-dot" title="Unsent comments" />}
        </Button>
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Version history"
          title="Version history"
          aria-pressed={panel === "history"}
          onClick={(e) => togglePanel("history", e.currentTarget)}
        >
          <History />
        </Button>
        {!info.archived ? (
          <Button
            size="sm"
            aria-label="Share document"
            title="Share document"
            onClick={(e) => show("share", e.currentTarget)}
          >
            <Share2 />
            <span className="docs-wide">Share</span>
          </Button>
        ) : (
          <Button size="sm" disabled={form.pending} onClick={() => form.invoke("reopen")}>
            Reopen
          </Button>
        )}
        <Popover open={menu} onOpenChange={setMenu}>
          <PopoverTrigger
            render={
              <Button
                size="icon-sm"
                variant="ghost"
                title="Document options"
                aria-label="Document options"
                ref={moreButton}
              />
            }
          >
            <Ellipsis />
          </PopoverTrigger>
          <PopoverContent align="end" className="docs-popover">
            {sync.editable && (
              <>
                <Button variant="ghost" onClick={() => show("rename", moreButton.current)}>
                  <Pencil />
                  Rename
                </Button>
                <Button variant="ghost" onClick={() => show("edit", moreButton.current)}>
                  <TextCursorInput />
                  Insert or replace text
                </Button>
              </>
            )}
            <Button
              variant="ghost"
              onClick={() => {
                setMenu(false);
                exportText();
              }}
            >
              <Download />
              Download text
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setMenu(false);
                exportHtml();
              }}
            >
              <Download />
              Download HTML
            </Button>
            <Button
              variant="ghost"
              onClick={() => {
                setMenu(false);
                window.setTimeout(() => window.print(), 100);
              }}
            >
              <Printer />
              Print
            </Button>
            <CopyLink id={info.id} />
            {info.role === "owner" && !info.archived && (
              <Button variant="ghost" onClick={() => show("archive", moreButton.current)}>
                <Archive />
                Archive
              </Button>
            )}
          </PopoverContent>
        </Popover>
      </div>
      {sync.editable && <Toolbar editor={editor} show={show} insert={<InsertBlock form={form} editor={editor} slash={slash} dismiss={()=>setSlash(undefined)} />} />}
      {state.storageUnavailable && dirty && (
        <p className="docs-alert">Offline recovery is unavailable. Keep this tab open until saved.</p>
      )}
      {state.previousDrafts.length > 0 && (
        <div className="docs-alert">
          <span>A previous version has offline edits.</span>
          <Button
            size="xs"
            variant="outline"
            onClick={() =>
              void localAction.run(async () => {
                const docs = await recoveredDocuments(sync);
                download(info.title + "-recovered.json", JSON.stringify(docs, null, 2), "application/json");
              })
            }
          >
            Download draft
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void localAction.run(() => sync.clearPreviousDrafts())}
          >
            Dismiss
          </Button>
        </div>
      )}
      {(state.error || blocked) && (
        <div className="docs-alert" role="alert">
          <span>{state.error || "You no longer have editing access."}</span>
          {blocked ? (
            <>
              <Button size="xs" variant="outline" onClick={exportText}>
                Download text
              </Button>
              <Button size="xs" variant="ghost" onClick={(e) => show("discard", e.currentTarget)}>
                Discard and reload
              </Button>
            </>
          ) : (
            <Button size="xs" variant="outline" onClick={() => void sync.refresh().catch(() => {})}>
              Retry
            </Button>
          )}
        </div>
      )}
      {(localAction.error || (!modal && form.error)) && (
        <p className="docs-alert" role="alert">
          {localAction.error || form.error}
        </p>
      )}
      {unmerged && input && <div className="docs-alert" role="alert">
        The document changed. Your draft was kept separately.
        <Button variant="outline" size="sm" onClick={() => download("Draft.txt", input.text)}>Download draft</Button>
      </div>}
      <div className="docs-canvas">
        <div className="docs-scroll" ref={setScrollTarget}>
          <article className="docs-paper">
            <h1>
              {sync.editable ? (
                <Button
                  variant="ghost"
                  aria-label="Rename document"
                  title="Rename document"
                  onClick={(e) => show("rename", e.currentTarget)}
                >
                  {info.title}
                  <Pencil />
                </Button>
              ) : (
                info.title
              )}
            </h1>
            {picker}
            <OpenLinkedBlock.Provider value={(source,position,button)=>{
              if (form.pending) return;
              linked.trigger.current=button;
              void form.run("readBlock",{blockPosition:position,blockKind:source.kind,sourceId:source.sourceId,blockParams:[]}).catch(()=>{});
            }}>
            <EditorContent
              editor={editor}
              onPointerDownCapture={(event) => {
                if (
                  inlineTarget !== null &&
                  !form.pending &&
                  event.target instanceof Node &&
                  editor.view.dom.contains(event.target)
                )
                  switchComment(null);
              }}
              onClick={(event) => {
                if (
                  event.detail > 1 ||
                  !window.getSelection()?.isCollapsed ||
                  !(event.target instanceof Element)
                )
                  return;
                const mark = event.target.closest<HTMLElement>("[data-doc-comment]");
                const id = mark?.dataset.docComment;
                setActiveComment(id ?? null);
                if (id) setPanel("comments");
              }}
              onKeyDownCapture={(event) => {
                if (
                  sync.editable &&
                  !event.nativeEvent.isComposing &&
                  (event.metaKey || event.ctrlKey) &&
                  event.altKey &&
                  event.code === "KeyM" &&
                  (!editor.state.selection.empty || !window.getSelection()?.isCollapsed)
                ) {
                  event.preventDefault();
                  event.stopPropagation();
                  commentSelection();
                  return;
                }
                reconcileCaret(editor, event.nativeEvent);
              }}
            />
            </OpenLinkedBlock.Provider>
            {sync.editable && scrollTarget && (
              <FloatingMenu editor={editor} className="docs-line-add" pluginKey="insertAtLine"
                options={{placement:"left", offset:6,flip:false,shift:false,scrollTarget}}>
                <Button aria-label="Add block" size="icon-sm" variant="ghost" title="Add block (/)"
                  onMouseDown={e=>e.preventDefault()}
                  onClick={()=>setSlash(slashTarget(editor.view,editor.state.selection.from,"",false))}>
                  <Plus/>
                </Button>
              </FloatingMenu>
            )}
            {sync.editable && scrollTarget && (
              <BubbleMenu
                editor={editor}
                pluginKey="commentSelection"
                options={menuOptions}
                updateDelay={65}
                resizeDelay={40}
                className="docs-selection"
              >
                {inlineTarget === null ? (
                  <>
                  <SelectionTools editor={editor}/>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Comment on selection"
                    title="Add comment (Ctrl/⌘ + Alt + M)"
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={commentSelection}
                  >
                    <MessageSquare />
                    <span>Comment</span>
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label="Reference selection in assistant"
                    title="Reference selection in assistant"
                    onMouseDown={event=>event.preventDefault()}
                    onClick={()=>{
                      const source = currentDocument();
                      if (source) insert(objectDocument(source));
                    }}
                  >
                    <Sparkles />
                    <span>Reference</span>
                  </Button>
                  </>
                ) : (
                  <CommentForm form={form} references={commentRefs} changeReferences={setCommentRefs} quote={inlineTarget.quote} dismiss={dismissComment} />
                )}
              </BubbleMenu>
            )}
          </article>
        </div>
        {panel && (
          <aside className="docs-panel" aria-label={"Document " + panel}>
            <PanelHeader name={panel} close={closePanel} />
            {panel === "comments" ? (
              <CommentsPanel
                references={commentRefs}
                changeReferences={setCommentRefs}
                form={form}
                editable={sync.editable}
                quote={commentAnchor?.quote ?? quote}
                drafts={drafts}
                active={activeComment}
                located={located}
                reveal={(id) => {
                  const panel = scrollTarget?.parentElement?.querySelector(".docs-panel");
                  if (panel && getComputedStyle(panel).position === "absolute") setPanel(null);
                  setActiveComment(id);
                  editor.commands.setMeta("commentSelection", "hide");
                  requestAnimationFrame(() =>
                    editor.view.dom
                      .querySelector(`[data-doc-comment="${id}"]`)
                      ?.scrollIntoView({ block: "center" }),
                  );
                }}
                anchor={(text) =>
                  setCommentAnchor((current) =>
                    text === null ? null : (current ?? captureTarget(editor, info.generation, text)),
                  )
                }
                resume={(selected) => {
                  switchComment(selected);
                  setCommentAnchor(selected);
                  requestAnimationFrame(() =>
                    document.querySelector<HTMLTextAreaElement>(".docs-panel textarea")?.focus(),
                  );
                }}
                discard={(selected) => {
                  const saved = new Map(drafts);
                  saved.delete(selected);
                  setDrafts(saved);
                }}
                comments={comments}
                resolve={resolve}
                resolving={localAction.pending}
              />
            ) : panel === "history" ? (
              <HistoryPanel
                form={form}
                history={history}
                path={sync.path}
                info={info}
                restore={(trigger) => show("restore", trigger)}
                before={before}
                navigate={setBefore}
                editable={sync.editable}
              />
            ) : (
              <div className="docs-panel-items">
                {outline.length ? (
                  outline.map((item) => (
                    <Button
                      variant="ghost"
                      key={item.position}
                      className="docs-outline-item"
                      style={{ paddingLeft: 10 + (item.level - 1) * 12 }}
                      onClick={() => {
                        editor.commands.setTextSelection(item.position);
                        editor.view
                          .domAtPos(item.position)
                          .node.parentElement?.scrollIntoView({ block: "center" });
                        editor.commands.focus();
                        setPanel(null);
                      }}
                    >
                      {item.text}
                    </Button>
                  ))
                ) : (
                  <p className="docs-empty">Headings will appear here.</p>
                )}
              </div>
            )}
          </aside>
        )}
      </div>
      <Dialog
        open={modal !== null}
        onOpenChange={(open: boolean) => {
          if (!open && !form.pending) closeModal();
        }}
      >
        <DialogContent className="docs-dialog" finalFocus={dialogTrigger}>
          {modal && (
            <>
              <DialogHeader className="">
                <DialogTitle className="">{dialogCopy[modal][0]}</DialogTitle>
                <DialogDescription className="">{dialogCopy[modal][1]}</DialogDescription>
              </DialogHeader>
              {modal === "share" ? (
                <SharePanel form={form} info={info} directoryError={people.error} retry={people.retry} />
              ) : (
                <form
                  className="docs-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (modal === "edit") return;
                    if (modal === "discard")
                      void localAction.run(async () => {
                        await sync.discardPending();
                        reload();
                      });
                    else form.invoke(modal);
                  }}
                >
                  {modal === "rename" && (
                    <DocField form={form} name="title" label="Document title" autoFocus required />
                  )}
                  {modal === "link" && (
                    <DocField form={form} name="url" label="Link URL" autoFocus required />
                  )}
                  {modal === "edit" && (
                    <>
                      <DocField form={form} name="find" label="Exact phrase" />
                      <DocField form={form} name="text" label="Text" autoFocus />
                      <div className="docs-actions">
                        <Button
                          size="sm"
                          type="button"
                          variant="outline"
                          disabled={form.pending || !String(form.values.find)}
                          onClick={() => form.invoke("replaceText")}
                        >
                          Replace phrase
                        </Button>
                        <Button
                          size="sm"
                          type="button"
                          variant="outline"
                          disabled={form.pending || !quote}
                          onClick={() => form.invoke("replaceSelection")}
                        >
                          Replace selection
                        </Button>
                        <Button
                          size="sm"
                          type="button"
                          disabled={form.pending || !inputText}
                          onClick={() => form.invoke("append")}
                        >
                          Append
                        </Button>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant="destructive"
                        disabled={form.pending || !inputText}
                        onClick={() => show("replace", dialogTrigger.current)}
                      >
                        Replace entire document…
                      </Button>
                    </>
                  )}
                  {modal === "restore" && <p>Restore version {String(form.values.version)}</p>}
                  {form.error && (
                    <p role="alert" className="docs-error">
                      {form.error}
                    </p>
                  )}
                  {modal !== "edit" && (
                    <div className="docs-actions">
                      <Button type="button" variant="ghost" disabled={form.pending} onClick={closeModal}>
                        Cancel
                      </Button>
                      <Button
                        type="submit"
                        disabled={
                          form.pending ||
                          localAction.pending ||
                          (modal === "rename" && !String(form.values.title).trim()) ||
                          (modal === "link" && !String(form.values.url).trim())
                        }
                      >
                        <Check />
                        {
                          {
                            rename: "Rename",
                            link: "Insert link",
                            archive: "Archive",
                            replace: "Replace",
                            restore: "Restore",
                            discard: "Discard and reload",
                          }[modal]
                        }
                      </Button>
                    </div>
                  )}
                </form>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default function DocumentScreen({ id, userId }: { id: string; userId: string }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ sync?: DocumentSync; input?: FirstInput; error?: string }>({});
  const { hash, state: route } = useLocation();
  const ticket = useRef(route?.accessTicket);
  const visit = useDocsVisit();
  const reload = useMemo(
    () => () => {
      setState({});
      setAttempt((value) => value + 1);
    },
    [],
  );
  useLayoutEffect(() => {
    const abort = new AbortController();
    let current: DocumentSync | undefined;
    const staged = takeOpening(ticket.current, id, userId);
    if (staged) {
      current = DocumentSync.fromOpening(staged.opening);
      setState({ sync: current, input: staged.input });
      return () => current?.close();
    }
    void DocumentSync.open(id, userId, abort.signal, visit)
      .then((sync) => {
        if (abort.signal.aborted) {
          sync.close();
          return;
        }
        current = sync;
        setState({ sync });
      })
      .catch((error) => {
        if (!abort.signal.aborted) setState({ error: errorMessage(error) });
      });
    return () => {
      abort.abort();
      current?.close();
    };
  }, [id, userId, attempt]);
  if (state.sync) return <ReadyDocument sync={state.sync} userId={userId} reload={reload} input={state.input} />;
  if (state.error)
    return (
      <div className="docs-empty" role="alert">
        <p>{state.error}</p>
        <Button variant="outline" onClick={reload}>
          Retry
        </Button>
        <Link to={{ pathname: "/docs", hash }}>Back to Docs</Link>
      </div>
    );
  return (
    <div className="docs-empty" role="status">
      Opening document…
    </div>
  );
}
