import { useImperativeHandle, useLayoutEffect, useState } from "react";
import { EditorContent, Extension, useEditor, type JSONContent } from "@tiptap/react";
import { StarterKit } from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extension-placeholder";
import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { closeHistory } from "@tiptap/pm/history";
import { OfficeReference, leafText } from "./node";
import { useInlinePicker } from "./useInlinePicker";
import { parts, spaceAfter, type InlineSpan, type MessageText } from "./model";
import type { ComposerProps, FirstReference } from "./InlineComposer";

function documentFor(value: MessageText): JSONContent {
  const content: JSONContent[] = [];
  for (const part of parts(value)) {
    if (typeof part !== "string") {
      content.push({ type: "officeReference", attrs: part });
      continue;
    }
    for (const [i, text] of part.split("\n").entries()) {
      if (i) content.push({ type: "hardBreak" });
      if (text) content.push({ type: "text", text });
    }
  }
  return { type: "doc", content: [{ type: "paragraph", content }] };
}

function project(doc: Node): MessageText {
  const references: InlineSpan[] = [];
  let body = "",
    offset = 0;
  doc.forEach((block, _, index) => {
    if (index) {
      body += "\n";
      offset++;
    }
    block.forEach((node) => {
      const text = node.text ?? leafText(node);
      const start = offset;
      body += text;
      offset += Array.from(text).length;
      if (node.type.name === "officeReference")
        references.push({ start, end: offset, path: node.attrs.path });
    });
  });
  return { body, references };
}

// Check before applying a transaction. A form rejecting an oversized string
// after the fact would leave the editor and the outgoing message out of sync.
function limits(max: number | undefined, warn: (reason: string) => void) {
  return Extension.create({
    name: "messageLimits",
    addProseMirrorPlugins: () => [
      new Plugin({
        filterTransaction(tr) {
          if (!tr.docChanged) return true;
          let length = tr.doc.childCount - 1,
            count = 0;
          tr.doc.descendants((node) => {
            if (node.type.name === "officeReference") count++;
            if (node.isInline) length += (node.text ?? leafText(node)).length;
          });
          if (count > 64) warn("Use at most 64 references at a time.");
          else if (max && length > max) warn("Use up to " + max.toLocaleString("en-US") + " characters.");
          else return true;
          return false;
        },
      }),
    ],
  });
}

export default function RichText({
  className,
  value,
  change,
  first,
  ref,
  disabled,
  autoFocus,
  label,
  placeholder,
  onKeyDown,
  onPaste,
  maxLength,
}: ComposerProps & { first?: FirstReference; className: string }) {
  const { editorProps, picker } = useInlinePicker();
  const [warning, warn] = useState("");
  const [initial] = useState(() => ({
    first,
    content: documentFor(first ? { body: first.before + first.after } : value),
    extensions: [
      StarterKit.configure({
        heading: false,
        bulletList: false,
        orderedList: false,
        listItem: false,
        blockquote: false,
        codeBlock: false,
        horizontalRule: false,
        bold: false,
        italic: false,
        strike: false,
        code: false,
        link: false,
        underline: false,
        trailingNode: false,
      }),
      OfficeReference,
      Placeholder.configure({ placeholder }),
      limits(maxLength, warn),
    ],
  }));
  const editor = useEditor({
    extensions: initial.extensions,
    content: initial.content,
    enableInputRules: false,
    enablePasteRules: false,
    editable: !disabled,
    shouldRerenderOnTransaction: false,
    editorProps: {
      ...editorProps,
      attributes: {
        role: "textbox",
        "aria-label": label,
        "aria-multiline": "true",
        class: className,
        ...(onKeyDown ? { "aria-keyshortcuts": "Enter Shift+Enter" } : {}),
      },
      handlePaste(view, event) {
        const text = event.clipboardData?.getData("text/plain");
        if (!text) return false;
        const { schema, tr } = view.state;
        const content: Node[] = [];
        for (const [i, line] of text.split(/\r\n?|\n/).entries()) {
          if (i) content.push(schema.nodes.hardBreak.create());
          if (line) content.push(schema.text(line));
        }
        view.dispatch(tr.replaceSelection(new Slice(Fragment.from(content), 0, 0)).scrollIntoView());
        return true;
      },
      clipboardTextSerializer: (slice) => slice.content.textBetween(0, slice.content.size, "\n", leafText),
    },
    onUpdate: ({ editor }) => {
      warn("");
      change(project(editor.state.doc));
    },
  });
  useImperativeHandle(ref, () => ({
    focus: (options) => editor?.view.dom.focus(options),
    insertText(text) {
      if (!editor?.isEditable) return;
      editor.chain().focus().insertContent({ type: "text", text }).run();
    },
  }));
  useLayoutEffect(() => {
    if (editor && !editor.isDestroyed && editor.isEditable !== !disabled)
      editor.setEditable(!disabled, false);
  }, [disabled, editor]);
  useLayoutEffect(() => {
    if (!editor || editor.isDestroyed) return;
    // Keep the first mention undoable just like later insertions. Existing
    // saved chips are part of the baseline, never synthetic edits.
    const { first } = initial;
    if (first) {
      const { tr, schema } = editor.state;
      const at = first.before.length + 1;
      const space = spaceAfter(first.after);
      tr.insert(at, schema.nodes.officeReference.create(first.choice));
      if (space) tr.insertText(space, at + 1);
      tr.setSelection(TextSelection.create(tr.doc, at + 1 + space.length));
      editor.view.dispatch(tr.setMeta("preventUpdate", true));
      editor.view.dispatch(closeHistory(editor.state.tr));
      editor.view.focus();
    } else if (autoFocus) {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.view.focus();
    }
  }, [editor, initial, autoFocus]);
  return (
    <>
      <EditorContent
        className="office-rich"
        editor={editor}
        onPasteCapture={onPaste}
        onKeyDownCapture={(event) => {
          if (event.target === editor?.view.dom) onKeyDown?.(event);
        }}
      />
      {warning && <span role="alert">{warning}</span>}
      {picker}
    </>
  );
}
