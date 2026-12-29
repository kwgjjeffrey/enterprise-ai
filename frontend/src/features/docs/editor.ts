import { PreviewBlock, blockText } from "./blocks";
import type { Node as ProseNode } from "@tiptap/pm/model";
import { OfficeReference, leafText } from "@/components/office-references/node";
import type { Editor } from "@tiptap/react";
import { TextSelection } from "@tiptap/pm/state";
import type { FirstInput } from "./opening";
import { StarterKit } from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Collaboration } from "@tiptap/extension-collaboration";
import { CollaborationCaret } from "@tiptap/extension-collaboration-caret";
import { TableKit } from "@tiptap/extension-table";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import type { DocumentSync } from "./collaboration";
import { commentMarks } from "./annotations";
import { userColor } from "./presence";

function safeUrl(href: string) {
  try {
    return (
      !/[\x00-\x1F\x7F]/.test(href) && ["http:", "https:", "mailto:", "tel:"].includes(new URL(href).protocol)
    );
  } catch {
    return false;
  }
}

export function extensions(sync: DocumentSync, userId: string) {
  const user = sync.snapshot().info.members.find((person) => person.userId === userId);
  return [
    StarterKit.configure({
      undoRedo: false,
      link: {
        openOnClick: false,
        defaultProtocol: "https",
        isAllowedUri: (href, ctx) => safeUrl(href) && ctx.defaultValidate(href),
      },
    }),
    OfficeReference,
    PreviewBlock,
    TaskList,
    TaskItem.configure({ nested: true }),
    TableKit.configure({ table: { resizable: true } }),
    Placeholder.configure({
      placeholder: ({ node }) => (node.type.name === "paragraph" ? "Start writing or type / for blocks" : ""),
    }),
    commentMarks,
    Collaboration.configure({ document: sync.doc }),
    CollaborationCaret.configure({
      provider: { awareness: sync.awareness },
      user: { name: user?.name ?? userId, color: userColor(userId) },
    }),
  ];
}

export function editorText(editor: Editor, until = Infinity) {
  // Match the server's semantic projection. Lists and tables wrap paragraphs
  // in several structural nodes, which must not introduce extra blank lines.
  const lines: string[] = [];
  editor.state.doc.descendants((node, position) => {
    if (position >= until) return false;
    if (node.type.name === "previewBlock") {
      lines.push(blockText(node.attrs.kind));
      return false;
    }
    if (node.isTextblock || node.type.name === "horizontalRule") {
      const size = Math.min(node.content.size, until - position - 1);
      lines.push(node.textBetween(0, size, "", leafText));
      return false;
    }
    return true;
  });
  return lines.join("\n");
}

// ProseMirror positions include structural tokens, unlike the plain text
// exposed by view. Derive both ends from the same projection as editorText.
export function documentExcerpt(editor: Editor) {
  const { from, to, empty } = editor.state.selection;
  if (empty) return { text: editorText(editor), start: 0, selected: false };
  const prefix = editorText(editor, from);
  return {
    text: editorText(editor, to).slice(prefix.length),
    start: Array.from(prefix).length,
    selected: true,
  };
}

// Textarea offsets and ProseMirror offsets are both UTF-16. Each paragraph
// boundary replaces one LF with two node tokens. Never parse pasted text as HTML.
export function acceptFirstInput(editor: Editor, input: FirstInput) {
  const { state, view } = editor;
  const { text, start, end, backward } = input;
  const tr = state.tr;
  if (!editor.isEmpty && editorText(editor) !== text) return false;
  if (text && editor.isEmpty) {
    const paragraphs = text
      .split("\n")
      .map((line) => state.schema.nodes.paragraph.create(null, line ? state.schema.text(line) : null));
    tr.replaceWith(0, state.doc.content.size, paragraphs);
  }
  const position = (offset: number) => offset + text.slice(0, offset).split("\n").length;
  tr.setSelection(
    TextSelection.create(tr.doc, position(backward ? end : start), position(backward ? start : end)),
  );
  view.dispatch(tr);
  view.focus();
  const scroll = view.dom.closest(".docs-scroll");
  if (scroll) scroll.scrollTop = input.scroll;
  return true;
}

/** A click followed immediately by Enter or deletion can precede the browser's
 * asynchronous selectionchange. Respect the new native caret instead of
 * applying the command to a previous nonempty selection. */
export function reconcileCaret(editor: Editor, event: KeyboardEvent) {
  if (
    event.isComposing ||
    editor.view.composing ||
    editor.state.selection.empty ||
    !["Enter", "Backspace", "Delete"].includes(event.key)
  )
    return;
  const caret = editor.view.dom.ownerDocument.getSelection();
  if (
    !caret?.isCollapsed ||
    !caret.anchorNode ||
    caret.anchorNode.nodeType !== Node.TEXT_NODE ||
    !editor.view.dom.contains(caret.anchorNode)
  )
    return;
  const pos = editor.view.posAtDOM(caret.anchorNode, caret.anchorOffset);
  if (pos >= 0 && pos <= editor.state.doc.content.size) editor.commands.setTextSelection(pos);
}

function selectedLeaf(node: ProseNode) {
  return node.type.name === "previewBlock" ? blockText(node.attrs.kind) : leafText(node);
}

export function selection(editor: Editor) {
  const { from, to } = editor.state.selection;
  return { from, to, text: editor.state.doc.textBetween(from, to, "\n", selectedLeaf) };
}

// A double click followed immediately by a shortcut can precede ProseMirror's
// selectionchange. Use the browser range only when it belongs to this editor.
export function commentQuote(editor: Editor, fromBrowser = false) {
  const { view } = editor;
  if (fromBrowser && !view.composing) {
    const browser = view.dom.ownerDocument.getSelection();
    if (browser && !browser.isCollapsed && browser.rangeCount) {
      const range = browser.getRangeAt(0);
      if (view.dom.contains(range.commonAncestorContainer)) {
        const from = view.posAtDOM(range.startContainer, range.startOffset);
        const to = view.posAtDOM(range.endContainer, range.endOffset);
        const current = editor.state.selection;
        if (from < to && (current.from !== from || current.to !== to))
          editor.commands.setTextSelection({ from, to });
      }
    }
  }
  return Array.from(selection(editor).text.slice(0, 2000)).slice(0, 1000).join("");
}

export function headings(editor: Editor) {
  const outline: { level: number; text: string; position: number }[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === "heading" && node.textContent) {
      outline.push({ level: Number(node.attrs.level), text: node.textContent, position: pos + 1 });
    }
    return !node.isTextblock;
  });
  return outline;
}

export function editSelection(
  editor: Editor,
  kind: "bold" | "heading" | "link" | "replaceSelection",
  value: string,
) {
  const { from, to } = selection(editor);
  const chain = editor.chain().focus();
  let ok = false;
  if (kind === "heading") ok = chain.toggleHeading({ level: 2 }).run();
  else if (kind === "link") {
    const href = value.trim();
    if (!safeUrl(href)) throw new Error("Enter a complete HTTP, HTTPS, email or telephone URL.");
    if (from === to && !editor.isActive("link")) {
      ok = chain
        .insertContent({ type: "text", text: href, marks: [{ type: "link", attrs: { href } }] })
        .run();
    } else ok = chain.extendMarkRange("link").setLink({ href }).run();
  } else {
    if (from === to) throw new Error("Select text in the document first.");
    if (kind === "bold") ok = chain.toggleBold().run();
    else if (value.includes("\n")) {
      const lines = value.split(/\r?\n/).map((text) => ({
        type: "paragraph",
        content: text ? [{ type: "text", text }] : [],
      }));
      ok = chain.insertContentAt({ from, to }, lines).run();
    } else {
      editor.view.dispatch(editor.state.tr.insertText(value, from, to));
      ok = true;
    }
  }
  if (!ok) throw new Error("This change is not available at the current selection.");
}

export function formatBlock(editor: Editor, style: keyof typeof import("./schema").textStyles, phrase = "") {
  if (!editor.isEditable) throw Error("This document is view only.");
  if (phrase) {
    const matches: number[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (!node.isTextblock) return true;
      const text = node.textBetween(0, node.content.size, "", "\ufffc");
      for (let i = text.indexOf(phrase); i >= 0 && matches.length < 2; i = text.indexOf(phrase, i + 1))
        matches.push(pos + 1 + i);
      return false;
    });
    if (matches.length !== 1) throw Error("Choose text that appears exactly once in a paragraph.");
    editor.commands.setTextSelection({ from: matches[0], to: matches[0] + phrase.length });
  }
  // A deferred focus() can steal focus from another command already open
  // on the next frame. Return to the editor in this transaction instead.
  const chain = editor.chain();
  const commands = {
    paragraph: () => chain.clearNodes(),
    h1: () => chain.setHeading({ level: 1 }),
    h2: () => chain.setHeading({ level: 2 }),
    h3: () => chain.setHeading({ level: 3 }),
    h4: () => chain.setHeading({ level: 4 }),
    bulletList: () => chain.toggleBulletList(),
    orderedList: () => chain.toggleOrderedList(),
    checklist: () => chain.toggleTaskList(),
    blockquote: () => chain.toggleBlockquote(),
    codeBlock: () => chain.toggleCodeBlock(),
    horizontalRule: () => chain.setHorizontalRule(),
    table: () => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
    bold: () => chain.toggleBold(),
    italic: () => chain.toggleItalic(),
    underline: () => chain.toggleUnderline(),
    strike: () => chain.toggleStrike(),
    code: () => chain.toggleCode(),
    clear: () => chain.unsetAllMarks().clearNodes(),
  };
  const applied = commands[style]().scrollIntoView().run();
  editor.view.focus();
  if (!applied) throw Error("Choose a paragraph that supports this formatting.");
}
