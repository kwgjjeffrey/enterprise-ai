import { useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Popover } from "@base-ui/react/popover";
import {
  ArrowUpRight,
  Bold,
  Bot,
  Code,
  CodeXml,
  Eraser,
  FileSpreadsheet,
  FileText,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Italic,
  List,
  ListChecks,
  ListOrdered,
  MessageCircle,
  Minus,
  Quote,
  SquareCheck,
  Strikethrough,
  Table2,
  Type,
  Underline,
  type LucideIcon,
} from "lucide-react";
import type { EditorView } from "@tiptap/pm/view";
import type { Editor } from "@tiptap/core";
import { Tooltip, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { Button } from "@/components/ui/button";
import { trackTrigger } from "./annotations";
import { textStyles } from "./schema";
import type { BlockKind } from "./blocks";
import "./menu.css";

export type Style = keyof typeof textStyles;
export type Command = { source: BlockKind } | { style: Style };
type Option = Command & { label: string; group: string; icon: LucideIcon; hint: string; keywords?: string };
function style(style: Style, icon: LucideIcon, hint = "", group = "Basic blocks"): Option {
  return { style, label: textStyles[style], icon, group, hint };
}
function source(source: BlockKind, label: string, icon: LucideIcon, keywords: string): Option {
  return { source, label, icon, group: "Workspace", hint: "", keywords };
}
const options = [
  source("spreadsheet", "Sheet", FileSpreadsheet, "spreadsheet workbook"),
  source("taskList", "Task list", ListChecks, "tasks tracker"),
  style("paragraph", Type),
  style("h1", Heading1, "#"),
  style("h2", Heading2, "##"),
  style("h3", Heading3, "###"),
  style("h4", Heading4, "####"),
  style("bulletList", List, "-"),
  style("orderedList", ListOrdered, "1."),
  style("checklist", SquareCheck, "[]"),
  style("blockquote", Quote, ">"),
  style("codeBlock", CodeXml),
  style("horizontalRule", Minus, "---"),
  style("table", Table2),
  style("bold", Bold, "⌘ B", "Text formatting"),
  style("italic", Italic, "⌘ I", "Text formatting"),
  style("underline", Underline, "⌘ U", "Text formatting"),
  style("strike", Strikethrough, "", "Text formatting"),
  style("code", Code, "", "Text formatting"),
  style("clear", Eraser, "", "Text formatting"),
  { ...source("document", "Document", FileText, "doc"), group: "More sources" },
  { ...source("conversation", "Conversation", MessageCircle, "messages chat"), group: "More sources" },
  { ...source("codex", "Agent session", Bot, "codex myflicker workbuddy chat"), group: "More sources" },
];
function Example({ item }: { item: Option }) {
  if ("source" in item) {
    if (item.source === "spreadsheet")
      return (
        <div className="sample-grid">
          <b>Team</b>
          <b>Budget</b>Design<span>400</span>Product<span>800</span>
        </div>
      );
    if (item.source === "taskList")
      return (
        <div className="sample-tasks">
          <div>
            Review brief <span>Done</span>
          </div>
          <div>
            Send draft <span>In progress</span>
          </div>
        </div>
      );
    return null;
  }

  switch (item.style) {
    case "bulletList":
      return (
        <ul>
          <li>First item</li>
          <li>Second item</li>
        </ul>
      );
    case "orderedList":
      return (
        <ol>
          <li>First item</li>
          <li>Second item</li>
        </ol>
      );
    case "checklist":
      return (
        <section>
          ☑ First item
          <br />☐ Second item
        </section>
      );
    case "horizontalRule":
      return <hr />;
    case "table":
      return (
        <div className="sample-table">
          <span />
          <span />
          <span />
          <span />
          <span />
          <span />
        </div>
      );
    case "blockquote":
      return <blockquote>Start with a question.</blockquote>;
    case "codeBlock":
      return <pre>count = 1</pre>;
    case "code":
      return <code>count</code>;
    case "bold":
      return <strong>Bold text</strong>;
    case "italic":
      return <em>Italic text</em>;
    case "underline":
      return <u>Underlined text</u>;
    case "strike":
      return <s>Strikethrough</s>;
    case "h1":
    case "h2":
    case "h3":
    case "h4":
      return <strong className={"sample-" + item.style}>{item.label}</strong>;
    default:
      return <section>Plain text</section>;
  }
}
function Choice({ item: o }: { item: Option }) {
  const preview = "style" in o || o.source === "spreadsheet" || o.source === "taskList";
  const row = (
    <Combobox.Item
      value={o}
      className="command-item"
      aria-label={o.label}
      data-type={"source" in o ? o.source : o.style}
      render={preview ? <TooltipTrigger delay={300} render={<div />} /> : undefined}
    >
      <o.icon size={18} strokeWidth={1.7} />
      <span>{o.label}</span>
      {"source" in o ? <ArrowUpRight size={14} /> : o.hint && <kbd>{o.hint}</kbd>}
    </Combobox.Item>
  );
  return preview ? (
    <Tooltip>
      {row}
      <TooltipContent side="right" sideOffset={12} className="block-example">
        <div>
          <Example item={o} />
        </div>
        {"source" in o
          ? o.source === "spreadsheet"
            ? "Create or link a sheet"
            : "Create or link a task list"
          : o.label}
      </TooltipContent>
    </Tooltip>
  ) : (
    row
  );
}

export function slashTarget(view: EditorView, from: number, query = "", typed = true) {
  const locate = trackTrigger(view, from);
  return {
    query,
    locate,
    typed,
    anchor: {
      contextElement: view.dom,
      getBoundingClientRect() {
        const pos = locate();
        if (view.isDestroyed || pos == null || pos > view.state.doc.content.size)
          return view.dom.getBoundingClientRect();
        const { left, top, bottom } = view.coordsAtPos(pos);
        return new DOMRect(left, top, 1, bottom - top);
      },
    },
  };
}
export type SlashTarget = ReturnType<typeof slashTarget>;

export function BlockMenu({
  target,
  editor,
  dismiss,
  choose,
}: {
  target: SlashTarget;
  editor: Editor;
  dismiss: () => void;
  choose: (command: Command) => void;
}) {
  const [query, setQuery] = useState(target.query);
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  const q = query.trim().toLowerCase();
  const items = options.filter((o) =>
    (o.label + " " + (o.keywords ?? "") + " " + ("style" in o ? o.style : "") + " " + o.hint)
      .toLowerCase()
      .includes(q),
  );
  function finish(choice: Option | "keep" | "erase") {
    if (done.current) return;
    done.current = true;
    dismiss();
    if (editor.isDestroyed || !editor.isEditable) return;
    const pos = target.locate();
    if (
      pos == null ||
      pos < 1 ||
      pos >= editor.state.doc.content.size ||
      !editor.state.doc.resolve(pos).parent.isTextblock
    )
      return;
    editor.commands.setTextSelection(pos);
    if (choice === "keep" && target.typed) editor.view.dispatch(editor.state.tr.insertText("/" + query));
    if (typeof choice !== "string") choose(choice);
    // Tiptap schedules focus on the next frame. The next keystroke can
    // already be on its way when a keyboard command closes this menu.
    if (typeof choice === "string" || "style" in choice) editor.view.focus();
  }
  return (
    <Popover.Root
      open
      onOpenChange={(open) => {
        if (!open) finish("keep");
      }}
    >
      <Popover.Portal>
        <Popover.Positioner
          anchor={target.anchor}
          side="bottom"
          align="start"
          sideOffset={8}
          collisionPadding={10}
          className="z-50"
        >
          <Popover.Popup
            className="docs-command"
            aria-label="Insert or format a block"
            initialFocus={input}
            finalFocus={false}
            onKeyDown={(e) => e.stopPropagation()}
          >
            <Combobox.Root
              inline
              open
              autoHighlight
              items={items}
              filteredItems={items}
              value={null}
              inputValue={query}
              itemToStringLabel={(o: Option) => o.label}
              onInputValueChange={(v, d) => {
                if (d.reason !== "item-press") setQuery(v);
              }}
              onValueChange={(o) => {
                if (o) finish(o);
              }}
            >
              <div className="command-search">
                <span aria-hidden>/</span>
                <Combobox.Input
                  ref={input}
                  autoFocus
                  autoComplete="off"
                  aria-label="Search blocks"
                  placeholder="Type to search"
                  maxLength={100}
                  onKeyDownCapture={(e) => {
                    if (e.nativeEvent.isComposing) return;
                    if (
                      e.key === "Escape" ||
                      (e.key === "Backspace" && !query) ||
                      (e.key === "Enter" && !items.length)
                    ) {
                      e.preventDefault();
                      e.stopPropagation();
                      finish(e.key === "Backspace" ? "erase" : "keep");
                    }
                  }}
                />
              </div>
              <Combobox.List className="command-list" aria-label="Blocks">
                {(o: Option, i: number) => (
                  <div key={o.group + o.label}>
                    {items[i - 1]?.group !== o.group && <div className="command-section">{o.group}</div>}
                    <Choice item={o} />
                  </div>
                )}
              </Combobox.List>
              {!items.length && (
                <div role="status" className="command-none">
                  No matching blocks
                </div>
              )}
            </Combobox.Root>
            <Button variant="ghost" size="sm" className="command-close" onClick={() => finish("keep")}>
              Close menu<kbd>Esc</kbd>
            </Button>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
