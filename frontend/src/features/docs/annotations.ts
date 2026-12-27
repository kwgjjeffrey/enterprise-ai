import type { MessageText } from "@/components/office-references/model";
import { useEffect, useState } from "react";
import { Extension, type Editor } from "@tiptap/core";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import {
  absolutePositionToRelativePosition,
  relativePositionToAbsolutePosition,
  ySyncPluginKey,
} from "@tiptap/y-tiptap";
import * as Y from "yjs";
import type { Comment } from "./network";

// Anchor the typed character itself, so a peer inserting just before the
// picker cannot move the pending replacement to a different @.
export function trackTrigger(view: EditorView, position: number) {
  const sync = ySyncPluginKey.getState(view.state);
  if (!sync) return () => position;
  const { type, doc, binding } = sync;
  const start = absolutePositionToRelativePosition(position, type, binding.mapping);
  const point = Y.createAbsolutePositionFromRelativePosition(start, doc);
  const anchor = point?.type instanceof Y.XmlText
    ? Y.createRelativePositionFromTypeIndex(point.type, point.index, 0)
    : start;
  return () => relativePositionToAbsolutePosition(doc, type, anchor, binding.mapping);
}

export type CommentTarget = Pick<Comment, "quote" | "generation" | "position">;
export type Draft = MessageText & { target: CommentTarget };

/** Stable endpoint IDs distinguish equal words, including in adjacent paragraphs.
 * Associate each edge towards the inside so typing next to a highlighted word
 * doesn't make the new characters part of the comment. */
export function captureTarget(editor: Editor, generation: number, quote: string): CommentTarget {
  const sync = ySyncPluginKey.getState(editor.state);
  const { from, to } = editor.state.selection;
  if (!sync || !quote.trim() || from === to) return { quote };
  const { type, doc, binding } = sync;
  const start = absolutePositionToRelativePosition(from, type, binding.mapping);
  const absolute = Y.createAbsolutePositionFromRelativePosition(start, doc);
  const anchor =
    absolute?.type instanceof Y.XmlText
      ? Y.createRelativePositionFromTypeIndex(absolute.type, absolute.index, 0)
      : start;
  const head = absolutePositionToRelativePosition(to, type, binding.mapping);
  return { quote, generation, position: { anchor, head } };
}

export function draftKey({ generation, position, quote }: CommentTarget) {
  return JSON.stringify(position ? [generation, position] : [quote]);
}

const marks = new PluginKey<DecorationSet>("commentMarks");

// Decorations are view state. They do not enter document history, exported
// markup, undo, the offline queue or the CRDT shared with other writers.
export const commentMarks = Extension.create({
  name: "commentMarks",
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: marks,
        state: {
          init: () => DecorationSet.empty,
          apply(tr, previous: DecorationSet) {
            return tr.getMeta(marks) ?? (tr.docChanged ? previous.map(tr.mapping, tr.doc) : previous);
          },
        },
        props: { decorations: (state) => marks.getState(state) },
      }),
    ];
  },
});

function locate(editor: Editor, generation: number, item: CommentTarget) {
  const sync = ySyncPluginKey.getState(editor.state);
  if (!sync || !item.position || generation !== item.generation) return;
  const { doc, type, binding } = sync;
  const resolve = (point: unknown) =>
    relativePositionToAbsolutePosition(doc, type, Y.createRelativePositionFromJSON(point), binding.mapping);
  const from = resolve(item.position.anchor);
  const to = resolve(item.position.head);
  if (from === null || to === null || from < 0 || from >= to || to > editor.state.doc.content.size) return;
  if (!editor.state.doc.textBetween(from, to).trim()) return;
  return { from, to };
}

/** Refresh from the shared coordinates after remote structural updates. Local
 * typing maps decorations in the transaction without scanning the document. */
export function useCommentMarks(
  editor: Editor | null,
  generation: number,
  items: Comment[] | undefined,
  active: string | null,
  composing: CommentTarget | null,
) {
  const [located, setLocated] = useState<Set<string>>(() => new Set());
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    let timer: number;
    const refresh = () => {
      if (editor.isDestroyed) return;
      const annotations: Decoration[] = [];
      const available = new Set<string>();
      for (const item of items ?? []) {
        if (item.resolved) continue;
        const span = locate(editor, generation, item);
        if (!span) continue;
        available.add(item.id);
        annotations.push(
          Decoration.inline(span.from, span.to, {
            class: "docs-comment-mark" + (item.id === active ? " is-active" : ""),
            "data-doc-comment": item.id,
          }),
        );
      }
      // Textarea focus clears the native selection. Highlight the exact same
      // relative range until the comment is posted, shelved or dismissed.
      const draft = composing && locate(editor, generation, composing);
      if (draft) annotations.push(Decoration.inline(draft.from, draft.to, { class: "docs-comment-target" }));
      const { tr, doc } = editor.state;
      editor.view.dispatch(
        tr.setMeta(marks, DecorationSet.create(doc, annotations)).setMeta("addToHistory", false),
      );
      setLocated((last) =>
        last.size === available.size && [...last].every((id) => available.has(id)) ? last : available,
      );
    };
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 160);
    };
    refresh();
    if (composing?.position || items?.some((item) => item.position && !item.resolved))
      editor.on("update", schedule);
    return () => {
      window.clearTimeout(timer);
      editor.off("update", schedule);
    };
  }, [editor, items, generation, active, composing]);
  return located;
}
