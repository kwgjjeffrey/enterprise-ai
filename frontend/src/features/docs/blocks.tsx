import { createContext, useContext, useEffect, useRef, useState } from "react";
import { TextSelection } from "@tiptap/pm/state";
import { Node as TiptapNode, type Editor } from "@tiptap/core";
import { NodeViewWrapper, ReactNodeViewRenderer, type NodeViewProps } from "@tiptap/react";
import {
  ArrowUpRight,
  Bot,
  ChevronDown,
  FileSpreadsheet,
  ListChecks,
  FileText,
  MessageCircle,
  Maximize2,
  RefreshCw,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { request } from "@/lib/api";
import { useOfficeEvents } from "@/lib/office-events";
import { ReferenceContent } from "../chat/ReferenceContent";
import { objectPath, type ObjectData } from "../chat/semantic-objects";
import { plain } from "../chat/reference-content";
import { blockKinds } from "./schema";
import { sessionPreview, validThread, type Agent } from "./session-preview";
import "./blocks.css";

export type BlockKind = keyof typeof blockKinds;
export type Locator = { kind: BlockKind; sourceId: string };
const sources = {
  taskList: { type: "taskList", topic: "tasks", Icon: ListChecks },
  spreadsheet: { type: "workbook", topic: "sheets", Icon: FileSpreadsheet },
  conversation: { type: "chat", topic: "messages", Icon: MessageCircle },
  document: { type: "document", topic: "docs", Icon: FileText },
} as const;
export const isAgent = (kind: BlockKind): kind is Agent =>
  kind === "codex" || kind === "myflicker" || kind === "workbuddy" || kind === "orca";
export function blockText(kind: BlockKind) {
  return isAgent(kind) ? "[Agent session]" : "[" + blockKinds[kind] + "]";
}
function valid({ kind, sourceId }: Locator) {
  return (
    typeof sourceId === "string" &&
    Object.hasOwn(blockKinds, kind) &&
    (isAgent(kind) ? validThread(sourceId) : /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(sourceId))
  );
}

type Read = { title: string; href: string; data: ObjectData };
async function resolve({ kind, sourceId }: Locator, signal: AbortSignal): Promise<Read> {
  if (!valid({ kind, sourceId })) throw new Error("Invalid block source.");
  if (isAgent(kind)) {
    const { threads, messages } = await sessionPreview(kind, signal, sourceId);
    const title = threads.find((t) => t.id === sourceId)!.title;
    const hash = new URLSearchParams({ agent: kind, thread: sourceId });
    return {
      title,
      href: location.pathname + "#" + hash,
      data: { type: "chat", path: "", preview: { messages: { items: messages } } },
    };
  }
  const { type, topic } = sources[kind];
  const path = objectPath(type, sourceId);
  const data = await request<ObjectData>("/api/objects/view?" + new URLSearchParams({ path }), {
    signal,
    cache: "no-store",
  });
  if (data.type !== type || data.path !== path) throw new Error("Unexpected source.");
  return {
    title: plain(data.title ?? data.name) || blockKinds[kind],
    href: "/" + topic + "/" + sourceId,
    data,
  };
}

export function previewBlocks(editor: Editor) {
  const blocks: (Locator & { position: number })[] = [];
  editor.state.doc.descendants((node, position) => {
    if (node.type.name === "previewBlock")
      blocks.push({ kind: node.attrs.kind, sourceId: node.attrs.sourceId, position });
    return !node.isTextblock;
  });
  return blocks;
}

// A just-inserted preview can consume the authorized read once. This cache is
// scoped to the editor instance and never enters Yjs or the offline journal.
const firstRead = new WeakMap<Editor, Map<string, Read>>();
const key = ({ kind, sourceId }: Locator) => kind + "/" + sourceId;
export async function insertBlock(editor: Editor, locator: Locator, docId: string) {
  if (!editor.isEditable) throw new Error("This document is view only.");
  if (locator.kind === "document" && locator.sourceId === docId)
    throw new Error("Choose a different document.");
  if (!valid(locator)) throw new Error("Choose a valid source.");
  const controller = new AbortController();
  function cancel() {
    controller.abort();
  }
  editor.on("destroy", cancel);
  let read: Read;
  try {
    read = await resolve(locator, controller.signal);
  } finally {
    editor.off("destroy", cancel);
  }
  if (editor.isDestroyed || !editor.isEditable) throw new Error("The editor is no longer available.");
  if (previewBlocks(editor).length >= 100) throw new Error("Use up to 100 previews per document.");
  const pending = firstRead.get(editor) ?? new Map<string, Read>();
  firstRead.set(editor, pending);
  pending.set(key(locator), read);
  // Keep selected text. A bare atom becomes the node selection in Tiptap,
  // so typing the next character would replace the preview. Move the caret
  // into the following paragraph in the same undoable transaction.
  const ok = editor
    .chain()
    .insertContentAt(
      editor.state.selection.to,
      { type: "previewBlock", attrs: locator },
      { updateSelection: false },
    )
    .command(({ tr }) => {
      let after = -1;
      tr.mapping.maps.at(-1)?.forEach((_from, _to, start, end) => {
        tr.doc.nodesBetween(start, end, (node, pos) => {
          if (node.type.name === "previewBlock" && node.attrs.sourceId === locator.sourceId)
            after = pos + node.nodeSize;
        });
      });
      if (after < 0) return false;
      if (!tr.doc.resolve(after).nodeAfter?.isTextblock)
        tr.insert(after, editor.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, after + 1));
      tr.scrollIntoView();
      return true;
    })
    .run();
  if (!ok) {
    pending.delete(key(locator));
    throw new Error("Place the cursor in a paragraph to insert a block.");
  }
}
export function checkBlock(editor: Editor, target: Locator, position: number) {
  const node =
    !editor.isDestroyed && valid(target) && position <= editor.state.doc.content.size
      ? editor.state.doc.nodeAt(position)
      : null;
  if (
    node?.type.name !== "previewBlock" ||
    node.attrs.kind !== target.kind ||
    node.attrs.sourceId !== target.sourceId
  )
    throw new Error("This block has changed. Select it again.");
  return node;
}

export function removeBlock(editor: Editor, target: Locator, position: number) {
  if (!editor.isEditable) throw Error("This document is view only.");
  const node = checkBlock(editor, target, position);
  editor
    .chain()
    .focus()
    .deleteRange({ from: position, to: position + node.nodeSize })
    .run();
}

export const OpenLinkedBlock = createContext<
  ((source: Locator, position: number, button: HTMLButtonElement) => void) | null
>(null);

function Preview({ editor, node, getPos, selected }: NodeViewProps) {
  const open = useContext(OpenLinkedBlock);
  const { kind, sourceId } = node.attrs as Locator;
  const [collapsed, setCollapsed] = useState(false);
  const native = isAgent(kind);
  const source = native ? undefined : sources[kind];
  const Icon = source?.Icon ?? Bot;
  const locator = key({ kind, sourceId });
  const initial = useRef(firstRead.get(editor)?.get(locator));
  const [result, setResult] = useState<Read | undefined>(initial.current);
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [connected, connect] = useState(!native || !!initial.current);
  const [near, setNear] = useState(!!initial.current);
  const block = useRef<HTMLDivElement>(null);
  useEffect(() => {
    firstRead.get(editor)?.delete(locator);
    const observer = new IntersectionObserver((entries) => setNear(entries.some((e) => e.isIntersecting)), {
      rootMargin: "300px",
    });
    if (block.current) observer.observe(block.current);
    return () => observer.disconnect();
  }, [editor, locator]);
  const reload = () => {
    connect(true);
    setVersion((v) => v + 1);
  };
  useOfficeEvents(
    source?.topic ?? "docs",
    (id) => {
      if (!native && (!id || id === sourceId)) reload();
    },
    !native,
  );
  useEffect(() => {
    if (!near || !connected) return;
    if (initial.current && version === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => {
        setError("");
        void resolve({ kind, sourceId }, controller.signal)
          .then((read) => {
            if (!controller.signal.aborted) setResult(read);
          })
          .catch((e) => {
            if (controller.signal.aborted) return;
            setResult(undefined);
            setError(native ? e.message : "This source is unavailable or you don’t have access.");
          });
      },
      version ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [near, connected, version, kind, sourceId, native]);
  return (
    <div
      ref={block}
      className="document-preview"
      data-kind={kind}
      data-selected={selected}
      contentEditable={false}
    >
      <header>
        <Icon size={18} />
        <div>
          <span>{native ? blockKinds[kind] + " session" : blockKinds[kind]}</span>
          <strong>{result?.title}</strong>
        </div>
        {result && (
          <>
            {open && (kind === "spreadsheet" || kind === "taskList") && (
              <Button
                size="xs"
                variant="outline"
                className="preview-open"
                aria-label={"Open " + result.title + " in document"}
                title="Open in document"
                onClick={(event) => {
                  const pos = getPos();
                  if (pos != null) open({ kind, sourceId }, pos, event.currentTarget);
                }}
              >
                <Maximize2 /> <span>Open</span>
              </Button>
            )}
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="Refresh preview"
              title="Refresh preview"
              onClick={reload}
            >
              <RefreshCw />
            </Button>
            <a
              target="_blank"
              rel="noopener noreferrer"
              href={result.href}
              aria-label={"Open " + result.title}
              title="Open source"
            >
              <ArrowUpRight size={16} />
            </a>
            <Button
              variant="ghost"
              size="icon-xs"
              aria-expanded={!collapsed}
              aria-label={collapsed ? "Expand preview" : "Collapse preview"}
              onClick={() => setCollapsed(!collapsed)}
            >
              <ChevronDown />
            </Button>
          </>
        )}
        {editor.isEditable && (
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label="Remove block"
            title="Remove block"
            onClick={() => {
              const pos = getPos();
              if (pos != null) removeBlock(editor, { kind, sourceId }, pos);
            }}
          >
            <X />
          </Button>
        )}
      </header>
      {!collapsed && (
        <div className="preview-body">
          {result ? (
            <ReferenceContent data={result.data} preview compact />
          ) : !connected ? (
            <Button size="sm" variant="outline" onClick={reload}>
              Preview on this device
            </Button>
          ) : error ? (
            <div role="status">
              {error}{" "}
              <Button size="sm" variant="link" onClick={reload}>
                Retry
              </Button>
            </div>
          ) : (
            <span role="status">Loading preview…</span>
          )}
        </div>
      )}
    </div>
  );
}

function PreviewNode(props: NodeViewProps) {
  return (
    <NodeViewWrapper contentEditable={false}>
      <Preview key={key(props.node.attrs as Locator)} {...props} />
    </NodeViewWrapper>
  );
}

export const PreviewBlock = TiptapNode.create({
  name: "previewBlock",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({
    kind: { default: null, rendered: false },
    sourceId: { default: null, rendered: false },
  }),
  parseHTML: () => [],
  renderHTML: ({ node }) => ["div", {}, blockText(node.attrs.kind)],
  renderText: ({ node }) => blockText(node.attrs.kind),
  extendNodeSchema: (extension) =>
    extension.name === "previewBlock"
      ? { leafText: (node: { attrs: Locator }) => blockText(node.attrs.kind) }
      : {},
  addNodeView: () => ReactNodeViewRenderer(PreviewNode),
});
