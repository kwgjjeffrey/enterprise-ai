import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { useAui, useAuiState } from "@assistant-ui/react";
import { File, Folder, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { promptText } from "@/features/chat/prompt-document";
import { LocalPathContext, useChatDraft } from "@/features/chat/draft-context";

const plainDocument = (value: string): JSONContent => ({ type: "doc", content: value.split("\n").map(text => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] })) });
const PromptEditorState = createContext({ disabled: false });

function PromptField({ node, updateAttributes, deleteNode }: NodeViewProps) {
  const { disabled } = useContext(PromptEditorState);
  const picker = useContext(LocalPathContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => { if (!busy && returnFocus.current) { returnFocus.current = false; trigger.current?.focus(); } }, [busy]);
  const { kind, placeholder, value, label } = node.attrs;
  async function choose() {
    setBusy(true); setError("");
    try { const path = await picker.pick(kind); if (path !== null) updateAttributes({ value: path }); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not choose a local path."); }
    finally { returnFocus.current = true; setBusy(false); }
  }
  return <NodeViewWrapper as="span" className="prompt-field" contentEditable={false} data-kind={kind} data-filled={Boolean(value)}>
    {kind === "reference" ? <span className="prompt-reference" title={value} aria-label={label || undefined}>{value}</span> : kind === "input" ? <Input aria-label={label || placeholder} placeholder={placeholder} value={value} disabled={disabled}
      style={{ width: `${Math.min(36, Math.max(14, String(value || placeholder).length + 1))}ch` }}
      onChange={event => updateAttributes({ value: event.target.value })}
      onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      : <Button ref={trigger} type="button" size="sm" variant="outline" className="prompt-path" title={value || placeholder}
        aria-label={value ? `Change local ${kind}: ${value}` : placeholder} disabled={disabled || busy || !picker.available} onClick={choose}>
        {kind === "directory" ? <Folder size={13} /> : <File size={13} />}<span>{busy ? "Choosing…" : value || placeholder}</span>
      </Button>}
    <Button type="button" size="icon-sm" variant="ghost" className="prompt-remove" aria-label={`Remove ${placeholder}`} disabled={disabled || busy} onClick={deleteNode}><X size={11} /></Button>
    {(kind === "file" || kind === "directory") && !picker.available && <span role="status" className="prompt-path-error">Update Recruitment Superpower to choose local paths.</span>}
    {error && <span role="alert" className="prompt-path-error">{error}</span>}
  </NodeViewWrapper>;
}

const PromptFieldNode = Node.create({
  name: "promptField", group: "inline", inline: true, atom: true,
  addAttributes: () => ({ id: { default: "" }, kind: { default: "input" }, placeholder: { default: "Enter a value" }, label: { default: "" }, value: { default: "" } }),
  parseHTML: () => [{ tag: 'span[data-prompt-field]' }],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-prompt-field": "" })],
  renderText: ({ node }) => String(node.attrs.value ?? ""),
  addNodeView: () => ReactNodeViewRenderer(PromptField, { as: "span" }),
});

export function StructuredPromptInput({ autoFocus }: { autoFocus?: boolean }) {
  const aui = useAui();
  const text = useAuiState(state => state.composer.text);
  const disabled = useAuiState(state => state.thread.isDisabled || state.thread.isRunning);
  const draft = useChatDraft();
  const projected = useRef(text);
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: false, bulletList: false, orderedList: false, listItem: false, blockquote: false, codeBlock: false, horizontalRule: false, bold: false, italic: false, strike: false, code: false, link: false, underline: false }), Placeholder.configure({ placeholder: "Send a message…" }), PromptFieldNode],
    content: plainDocument(text), autofocus: autoFocus ? "end" : false,
    editorProps: { attributes: { role: "textbox", "aria-label": "Message input", "aria-multiline": "true", class: "structured-prompt-editor" } },
    onUpdate: ({ editor }) => { const next = promptText(editor.getJSON()); projected.current = next; aui.composer().setText(next); },
  });
  useEffect(() => { editor?.setEditable(!disabled); }, [editor, disabled]);
  useEffect(() => {
    if (editor && text !== projected.current) { projected.current = text; editor.commands.setContent(plainDocument(text), { emitUpdate: false }); }
  }, [editor, text]);
  useEffect(() => {
    if (!editor || !draft.pending) return;
    const { id, document } = draft.pending;
    const previousFields = editor.view.dom.querySelectorAll('.prompt-field input').length;
    editor.chain().focus("end").insertContent(document.content ?? []).run();
    draft.consumed(id);
    requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.view.dom.querySelectorAll<HTMLInputElement>('.prompt-field input')[previousFields]?.focus();
    });
  }, [editor, draft.pending?.id]);
  return <PromptEditorState.Provider value={{ disabled }}><div className="structured-prompt-input" onKeyDown={event => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.target instanceof HTMLElement && event.target.isContentEditable) {
      event.preventDefault(); if (!disabled && aui.composer().getState().canSend) aui.composer().send();
    }
  }}><EditorContent editor={editor} /></div></PromptEditorState.Provider>;
}
