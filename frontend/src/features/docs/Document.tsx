import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "react-router-dom";
import { EditorContent, useEditor } from "@tiptap/react";
import {
  Archive,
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
  Pencil,
  Printer,
  Share2,
  TextCursorInput,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { type RegisteredPerson } from "@/components/omni/people-source";
import { useAction, useApi } from "@/lib/api";
import { useOfficeDraft } from "@/lib/office-draft";
import { useOfficeConnection, useOfficeEvents } from "@/lib/office-events";
import { usePageForm, type FormController } from "@/lib/pages/use-form";
import { DocumentSync, recoveredDocuments } from "./collaboration";
import { editorText, editSelection, extensions, headings, reconcileCaret, selection } from "./editor";
import { Toolbar } from "./toolbar";
import {
  Avatar,
  CommentsPanel,
  CopyLink,
  DocField,
  HistoryPanel,
  PanelHeader,
  SharePanel,
  type Modal,
  type Panel,
} from "./panels";
import { docPage } from "./schema";
import { usePresence } from "./presence";
import { download, errorMessage, write, type Comment, type Receipt, type Result, type Version } from "./network";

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

function ReadyDocument({ sync, userId, reload }: { sync: DocumentSync; userId: string; reload: () => void }) {
  const state = useSyncExternalStore(sync.subscribe, sync.snapshot);
  const { info, dirty, blocked } = state;
  const { hash } = useLocation();
  const connection = useOfficeConnection();
  const peers = usePresence(sync, !info.archived && !blocked && info.members.length > 1);
  const editorExtensions = useMemo(() => extensions(sync, userId), [sync, userId]);
  const editor = useEditor(
    {
      extensions: editorExtensions,
      editable: sync.editable,
      shouldRerenderOnTransaction: false,
      editorProps: { attributes: { class: "docs-prose", "aria-label": "Document content", spellcheck: "true" } },
    },
    [sync],
  );
  const [panel, setPanel] = useState<Panel | null>(null);
  const [modal, setModal] = useState<Modal | null>(null);
  const [menu, setMenu] = useState(false);
  const [outline, setOutline] = useState<ReturnType<typeof headings>>([]);
  const [before, setBefore] = useState<number[]>([]);
  const [quote, setQuote] = useState("");
  const dialogTrigger = useRef<HTMLButtonElement>(null);
  const panelTrigger = useRef<HTMLButtonElement>(null);
  const moreButton = useRef<HTMLButtonElement>(null);
  const reviewed = useRef(info);
  const localAction = useAction();
  const people = useApi<RegisteredPerson[]>(info.role === "owner" && !info.archived ? "/api/evaluators" : null);
  const comments = useApi<{ items: Comment[] }>(panel === "comments" ? sync.path + "/comments" : null);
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
    const chosen = () => setQuote(Array.from(selection(editor).text.slice(0, 2000)).slice(0, 1000).join(""));
    update();
    chosen();
    editor.on("update", update).on("selectionUpdate", chosen);
    return () => {
      window.clearTimeout(timer);
      editor.off("update", update).off("selectionUpdate", chosen);
    };
  }, [editor]);
  useEffect(() => {
    if (panel === "comments") comments.retry();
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
    form.change({ find: "", text: "", url: "", title: sync.snapshot().info.title, personId: null, role: "editor" });
  }

  function closePanel() {
    setPanel(null);
    panelTrigger.current?.focus();
  }
  function togglePanel(name: Panel, button: HTMLButtonElement) {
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
    const result = await write<Receipt>(sync.path, "PUT", { kind, expectedRevision: latest.revision, ...fields });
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

  const form: FormController = usePageForm({
    page: docPage,
    view: "main",
    initial: { title: info.title },
    ready: Boolean(editor),
    error: blocked === "denied" ? "Document access is no longer available." : undefined,
    options: () => ({ people: peopleOptions }),
    loaded: () =>
      editor
        ? {
            document: { ...info, text: editorText(editor), synced: !dirty && !blocked, headings: headings(editor) },
            selection: selection(editor),
            comments: comments.data?.items ?? [],
            versions: history.data?.items ?? [],
          }
        : undefined,
    actions: {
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
        const expectedAccessRevision = modal === "share" ? reviewed.current.accessRevision : current.accessRevision;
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
        await sync.flush();
        const quoted = Array.from(selection(editor).text.slice(0, 2000)).slice(0, 1000).join("");
        const payload = JSON.stringify([values.comment, quoted]);
        if (pendingComment.current?.payload !== payload)
          pendingComment.current = { payload, id: crypto.randomUUID() };
        const result = await write<{ id: string }>(sync.path + "/comments", "POST", {
          operationId: pendingComment.current.id,
          body: values.comment,
          quote: quoted,
        });
        pendingComment.current = undefined;
        form.change({ comment: "" });
        setPanel("comments");
        comments.retry();
        sync.notify();
        return result;
      },
    },
  });
  useOfficeDraft(dirty || Boolean(form.values.comment) || form.pending);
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
      <div className="docs-document-bar">
        <Link
          className="docs-back"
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
      {sync.editable && <Toolbar editor={editor} show={show} />}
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
          <Button size="xs" variant="ghost" onClick={() => void localAction.run(() => sync.clearPreviousDrafts())}>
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
      <div className="docs-canvas">
        <div className="docs-scroll">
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
            <EditorContent
              editor={editor}
              onKeyDownCapture={(event) => reconcileCaret(editor, event.nativeEvent)}
            />
          </article>
        </div>
        {panel && (
          <aside className="docs-panel" aria-label={"Document " + panel}>
            <PanelHeader name={panel} close={closePanel} />
            {panel === "comments" ? (
              <CommentsPanel
                form={form}
                editable={sync.editable}
                quote={quote}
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
                        editor.view.domAtPos(item.position).node.parentElement?.scrollIntoView({ block: "center" });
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
                  {modal === "link" && <DocField form={form} name="url" label="Link URL" autoFocus required />}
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
  const [state, setState] = useState<{ sync?: DocumentSync; error?: string }>({});
  const { hash } = useLocation();
  const reload = useMemo(
    () => () => {
      setState({});
      setAttempt((value) => value + 1);
    },
    [],
  );
  useEffect(() => {
    const abort = new AbortController();
    let current: DocumentSync | undefined;
    void DocumentSync.open(id, userId, abort.signal)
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
  if (state.sync) return <ReadyDocument sync={state.sync} userId={userId} reload={reload} />;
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
