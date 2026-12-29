import { type Editor } from "@tiptap/core";
import { BlockMenu, type SlashTarget } from "./BlockMenu";
import { useEffect, useRef, useState } from "react";
import { Bot, CirclePlus, FileSpreadsheet, FileText, ListChecks, MessageCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { SemanticControl } from "@/components/semantic-control";
import { Tabs } from "@/components/omni/navigation";
import { request } from "@/lib/api";
import { libraryPath } from "@/lib/docs-navigation";
import type { FormController } from "@/lib/pages/use-form";
import type { Room } from "../messages/model";
import { isAgent, type BlockKind } from "./blocks";
import type { Files } from "./filing";
import { blockKinds } from "./schema";
import { sessionPreview } from "./session-preview";
import { errorMessage } from "./network";

const tabs = [
  { value: "spreadsheet", label: "Sheet", content: null },
  { value: "taskList", label: "Tasks", content: null },
  { value: "document", label: "Doc", content: null },
  { value: "conversation", label: "Conversation", content: null },
  { value: "agent", label: "Agent session", content: null },
];
const agents = Object.entries(blockKinds)
  .filter(([key]) => isAgent(key as BlockKind))
  .map(([value, label]) => ({ value, label }));
type Source = { id: string; title: string; detail: string };
type Page = { items: Source[]; more: boolean };

function Sources({ form, close }: { form: FormController; close: () => void }) {
  const kind = form.values.blockKind as BlockKind;
  const local = isAgent(kind);
  const q = String(form.values.blockSearch);
  const [data, setData] = useState<Page>();
  const [error, setError] = useState("");
  const [offset, setOffset] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const fields = form.view.params.properties;
  const filter = local || kind === "conversation" ? "" : q;
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setData(undefined);
    setError("");
    async function load(): Promise<Page> {
      if (isAgent(kind)) {
        const { threads } = await sessionPreview(kind, signal);
        return { items: threads.map((t) => ({ ...t, detail: blockKinds[kind] })), more: false };
      }
      if (kind === "conversation") {
        const { rooms } = await request<{ rooms: Room[] }>("/api/messages", { signal });
        return {
          items: rooms.map((r) => ({
            id: r.id,
            title: r.name,
            detail: r.kind === "direct" ? "Direct chat" : r.memberCount + " members",
          })),
          more: false,
        };
      }
      const { items, more } = await request<Files>(libraryPath(filter, "all", kind, offset), { signal });
      return {
        items: items
          .filter((f) => f.id !== form.values.id)
          .map((f) => ({
            id: f.id,
            title: f.title,
            detail: f.ownerName + " · " + new Date(f.updatedAt).toLocaleDateString(),
          })),
        more,
      };
    }
    const timer = window.setTimeout(
      () =>
        void load()
          .then((page) => {
            if (!signal.aborted) setData(page);
          })
          .catch((e) => {
            if (!signal.aborted) setError(errorMessage(e));
          }),
      filter ? 200 : 0,
    );
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [filter, kind, offset, attempt, form.values.id]);
  const creatable = kind === "spreadsheet" || kind === "taskList";
  const Icon = local
    ? Bot
    : kind === "conversation"
      ? MessageCircle
      : kind === "spreadsheet"
        ? FileSpreadsheet
        : kind === "taskList"
          ? ListChecks
          : FileText;
  const matches = data?.items.filter(
    (item) => filter || item.title.toLowerCase().includes(q.trim().toLowerCase()),
  );
  function changeKind(value: unknown) {
    setOffset(0);
    form.change({ blockKind: value === "agent" ? "codex" : value, blockSearch: "", sourceId: "" });
  }
  return (
    <>
      <Tabs label="Source type" items={tabs} value={local ? "agent" : kind} onChange={changeKind} />
      <div className="block-filters">
        <SemanticControl
          field={fields.blockSearch}
          value={q}
          autoFocus
          change={(blockSearch) => {
            setOffset(0);
            form.change({ blockSearch });
          }}
          disabled={form.pending}
        />
        {local && (
          <SemanticControl
            field={fields.blockKind}
            choices={agents}
            required
            value={kind}
            change={changeKind}
            disabled={form.pending}
          />
        )}
      </div>
      {creatable && (
        <Button
          variant="ghost"
          className="new-source"
          disabled={form.pending || q.trim().length > 180}
          onClick={() =>
            void form
              .run("createBlock", {
                blockKind: kind,
                blockTitle: q.trim() || "Untitled " + blockKinds[kind].toLowerCase(),
              })
              .then(close)
              .catch(() => {})
          }
        >
          <Plus size={16} />{" "}
          <span>{q.trim() ? "Create “" + q.trim() + "”" : "New " + blockKinds[kind].toLowerCase()}</span>
        </Button>
      )}
      <div className="block-sources" aria-busy={!data && !error}>
        {form.error && (
          <p role="alert" className="docs-error">
            {form.error}
          </p>
        )}
        {error ? (
          <div className="docs-empty" role="alert">
            {error}
            <Button variant="outline" onClick={() => setAttempt((v) => v + 1)}>
              Retry
            </Button>
          </div>
        ) : !matches ? (
          <p className="docs-empty" role="status">
            Loading…
          </p>
        ) : matches.length ? (
          matches.map((item) => (
            <Button
              key={item.id}
              className="block-choice"
              variant="ghost"
              aria-label={"Insert " + item.title}
              disabled={form.pending}
              onClick={() =>
                void form
                  .run("insertBlock", { blockKind: kind, sourceId: item.id })
                  .then(close)
                  .catch(() => {})
              }
            >
              <Icon />
              <span>
                <strong>{item.title}</strong>
                <small>{item.detail}</small>
              </span>
              <Plus className="ml-auto" />
            </Button>
          ))
        ) : (
          <p className="docs-empty">No matching sources</p>
        )}
        {!!data && (offset > 0 || data.more) && (
          <div className="docs-pages">
            <Button
              variant="outline"
              size="sm"
              disabled={offset === 0}
              onClick={() => setOffset(offset - 50)}
            >
              Previous
            </Button>
            <Button variant="outline" size="sm" disabled={!data.more} onClick={() => setOffset(offset + 50)}>
              Next
            </Button>
          </div>
        )}
      </div>
    </>
  );
}

export function InsertBlock({
  form,
  editor,
  slash,
  dismiss,
}: {
  form: FormController;
  editor: Editor;
  slash?: SlashTarget;
  dismiss: () => void;
}) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const inserted = useRef(false);
  function openPicker(kind: BlockKind, fromEditor = false) {
    inserted.current = fromEditor;
    form.change({ blockKind: kind, blockSearch: "", sourceId: "" });
    setOpen(true);
  }
  const local = isAgent(form.values.blockKind as BlockKind);
  return (
    <>
      <Button
        size="sm"
        variant="ghost"
        className="block-trigger"
        aria-label="Insert block"
        title="Insert block"
        ref={trigger}
        disabled={form.pending}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => openPicker("spreadsheet")}
      >
        <CirclePlus />
        Insert block
      </Button>
      {slash && (
        <BlockMenu
          editor={editor}
          target={slash}
          dismiss={dismiss}
          choose={(command) => {
            if ("source" in command) openPicker(command.source, true);
            else void form.run("formatBlock", { textStyle: command.style, styleTarget: "" }).catch(() => {});
          }}
        />
      )}
      <Dialog
        open={open}
        onOpenChange={(value: boolean) => {
          if (!form.pending) setOpen(value);
        }}
      >
        <DialogContent
          className="docs-dialog block-picker"
          finalFocus={() => {
            if (inserted.current) {
              requestAnimationFrame(() => {
                if (!editor.isDestroyed) editor.commands.focus();
              });
              return false;
            }
            return trigger.current;
          }}
        >
          <DialogTitle className="pr-6">Insert block</DialogTitle>
          <DialogDescription className="text-sm">
            {local
              ? "Session history stays on this device. Other readers need the same local session."
              : "Readers need access to the original source."}
          </DialogDescription>
          {open && (
            <Sources
              form={form}
              close={() => {
                inserted.current = true;
                setOpen(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
