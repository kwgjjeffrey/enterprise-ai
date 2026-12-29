import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type Ref,
} from "react";
import { Textarea } from "@/components/ui/textarea";
import { InlinePicker } from "./Picker";
import { spaceAfter, triggerAfter, type MessageText, type Reference } from "./model";

type Editor = typeof import("./RichText").default;
let cachedEditor: Editor | undefined;

export type FirstReference = { before: string; after: string; choice: Reference };
type RichDraft = { body: string; first?: FirstReference };
export type MessageInput = { focus(options?: FocusOptions): void; insertText(value: string): void };
export type ComposerProps = {
  ref?: Ref<MessageInput>;
  value: MessageText;
  change: (value: MessageText) => void;
  label: string;
  placeholder?: string;
  maxLength?: number;
  autoFocus?: boolean;
  multiline?: boolean;
  disabled?: boolean;
  onPaste?: (event: ClipboardEvent<HTMLElement>) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLElement>) => void;
};

// Keep the inbox and plain-text drafts independent of the editor bundle.
// The first picked reference promotes this draft to a ProseMirror document.
export function InlineComposer(props: ComposerProps) {
  const {
    value: { body, references },
    change,
    disabled,
    label,
    placeholder,
    maxLength,
    autoFocus,
  } = props;
  const input = useRef<HTMLTextAreaElement>(null);
  const editor = useRef<MessageInput>(null);
  const [trigger, setTrigger] = useState<number>();
  // Remember the projection produced by the editor. An external clear
  // (send, discard or draft change) must also discard the undo history.
  const [draft, setDraft] = useState<RichDraft | null>(() => (references?.length ? { body } : null));
  const [warning, setWarning] = useState("");
  const [RichText, setEditor] = useState(() => cachedEditor);
  const needsEditor = trigger !== undefined || Boolean(draft);
  useEffect(() => {
    if (!needsEditor || RichText) return;
    let active = true;
    import("./RichText").then(
      (module) => {
        cachedEditor = module.default;
        if (active) setEditor(() => module.default);
      },
      () => {
        if (!active) return;
        setTrigger(undefined);
        setWarning("Could not load references. Reconnect and reload to try again.");
      },
    );
    return () => {
      active = false;
    };
  }, [needsEditor, RichText]);
  if (draft?.body !== body && (draft || references?.length)) setDraft(references?.length ? { body } : null);
  const multiline = props.multiline || autoFocus;
  const field = multiline ? "office-multiline" : "im-text";
  function focusAt(pos: number) {
    requestAnimationFrame(() => {
      input.current?.focus({ preventScroll: true });
      input.current?.setSelectionRange(pos, pos);
    });
  }
  useImperativeHandle(props.ref, () => ({
    focus(options) {
      if (editor.current) editor.current.focus(options);
      else input.current?.focus(options);
    },
    insertText(text) {
      if (disabled) return;
      if (editor.current) return editor.current.insertText(text);
      const node = input.current;
      if (!node) return;
      const start = node.selectionStart;
      const next = body.slice(0, start) + text + body.slice(node.selectionEnd);
      if (maxLength && next.length > maxLength) return;
      change({ body: next });
      focusAt(start + text.length);
    },
  }));
  function finish(choice: Reference | "cancel" | "erase") {
    setTrigger(undefined);
    if (trigger === undefined || body[trigger] !== "@" || disabled) return;
    if (choice === "cancel") return focusAt(trigger + 1);
    const before = body.slice(0, trigger);
    const after = body.slice(trigger + 1);
    if (choice === "erase") {
      change({ body: before + after });
      return focusAt(trigger);
    }
    const text = "@" + choice.label;
    const space = spaceAfter(after);
    const next = before + text + space + after;
    if (maxLength && next.length > maxLength) {
      setWarning("Shorten the message to add this reference.");
      return focusAt(trigger + 1);
    }
    const start = Array.from(before).length;
    setDraft({ body: next, first: { before, after, choice } });
    change({ body: next, references: [{ start, end: start + Array.from(text).length, path: choice.path }] });
  }
  if (draft && draft.body === body) {
    if (!RichText)
      return (
        <>
          <Textarea className={field} aria-label={label} readOnly value={body} />
          {warning && <span role="alert">{warning}</span>}
        </>
      );
    return (
      <RichText
        {...props}
        className={field}
        ref={editor}
        first={draft.first}
        change={(next) => {
          setDraft({ body: next.body });
          change(next);
        }}
      />
    );
  }
  return (
    <>
      <Textarea
        ref={input}
        className={field}
        rows={multiline ? 3 : 1}
        aria-label={label}
        placeholder={placeholder}
        aria-keyshortcuts={props.onKeyDown ? "Enter Shift+Enter" : undefined}
        maxLength={maxLength}
        value={body}
        onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => {
          const { value, selectionStart } = event.target;
          const pos = selectionStart - 1;
          setWarning("");
          change({ body: value });
          const native = event.nativeEvent as InputEvent;
          if (
            value[pos] === "@" &&
            native.data === "@" &&
            !native.isComposing &&
            native.inputType !== "insertFromPaste" &&
            triggerAfter(value.slice(0, pos))
          ) {
            setTrigger(pos);
          } else setTrigger(undefined);
        }}
        disabled={disabled}
        autoFocus={autoFocus}
        onPaste={props.onPaste}
        onKeyDown={props.onKeyDown}
      />
      {warning && <span role="alert">{warning}</span>}
      {trigger !== undefined && body[trigger] === "@" && !disabled && input.current && (
        <InlinePicker preparing={!RichText} anchor={input.current} finish={finish} />
      )}
    </>
  );
}
