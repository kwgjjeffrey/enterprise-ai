import { useCallback, useState } from "react";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { InlinePicker } from "./Picker";
import { useOpenReference } from "./preview";
import { triggerAfter, spaceAfter, type Reference } from "./model";

type Track = (view: EditorView, position: number) => () => number | null;
function at(view: EditorView, position: number, track?: Track) {
  const locate = track?.(view, position) ?? (() => position);
  const anchor = {
    contextElement: view.dom,
    getBoundingClientRect() {
      if (view.isDestroyed) return new DOMRect();
      const pos = locate();
      if (pos == null || pos > view.state.doc.content.size) return view.dom.getBoundingClientRect();
      const { left, top, bottom } = view.coordsAtPos(pos);
      return new DOMRect(left, top, 1, bottom - top);
    },
  };
  return { view, locate, anchor };
}

// The editor retains ownership of the text and selection. Only an explicit
// choice replaces the typed @. In a shared document the trigger moves with Yjs.
export function useInlinePicker(track?: Track) {
  const open = useOpenReference();
  const [target, setTarget] = useState<ReturnType<typeof at>>();
  const begin = useCallback(
    (view: EditorView, from: number) => {
      if (!view.editable || view.isDestroyed) return;
      setTarget(at(view, from, track));
    },
    [track],
  );

  function activate(event: Event) {
    const trigger = event.target instanceof Element && event.target.closest<HTMLElement>("[data-office-ref]");
    if (!trigger) return false;
    event.preventDefault();
    event.stopPropagation();
    open({ trigger, path: trigger.dataset.officeRef!, label: trigger.textContent!.slice(1) });
    return true;
  }
  const editorProps = {
    handleDOMEvents: {
      click(_view: EditorView, event: MouseEvent) {
        return activate(event);
      },
      keydown(_view: EditorView, event: KeyboardEvent) {
        return (event.key === "Enter" || event.key === " ") && activate(event);
      },
    },
    handleTextInput(view: EditorView, from: number, to: number, text: string) {
      if (text !== "@" || !view.editable || view.composing) return false;
      const { doc } = view.state;
      const parent = doc.resolve(from).parent;
      if (
        !(parent.type.name === "paragraph" || parent.type.name === "heading") ||
        !triggerAfter(doc.textBetween(Math.max(0, from - 1), from))
      )
        return false;
      view.dispatch(view.state.tr.insertText(text, from, to));
      begin(view, from);
      return true;
    },
  };

  function finish(choice: Reference | "cancel" | "erase") {
    setTarget(undefined);
    if (!target || target.view.isDestroyed || !target.view.editable) return;
    const { view } = target;
    const from = target.locate();
    const { doc, tr, schema } = view.state;
    if (
      choice !== "cancel" &&
      from != null &&
      from >= 1 &&
      from < doc.content.size &&
      doc.textBetween(from, from + 1) === "@" &&
      !doc.resolve(from).parent.type.spec.code
    ) {
      let cursor = from;
      if (choice === "erase") tr.delete(from, from + 1);
      else {
        tr.replaceWith(from, from + 1, schema.nodes.officeReference.create(choice));
        cursor++;
        const next = doc.resolve(from + 1).nodeAfter?.text;
        if (spaceAfter(next ?? "")) {
          tr.insertText(" ", cursor);
          cursor++;
        }
      }
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc, cursor)).scrollIntoView());
    }
    view.focus();
    requestAnimationFrame(() => {
      if (view.isDestroyed || !view.editable) return;
      view.focus();
      // A containing dialog can restore its own focus just after the
      // popover unmounts. Reclaim only this editor's enclosing dialog.
      const parent = view.dom.closest('[role="dialog"]');
      if (parent)
        requestAnimationFrame(() => {
          if (!view.isDestroyed && document.activeElement === parent) view.focus();
        });
    });
  }
  return { begin, editorProps, picker: target && <InlinePicker anchor={target.anchor} finish={finish} /> };
}
