import { createContext, useContext, useEffect, useRef, useState } from "react";
import { Node, mergeAttributes, type JSONContent } from "@tiptap/core";
import { EditorContent, NodeViewWrapper, ReactNodeViewRenderer, useEditor, type NodeViewProps } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Placeholder from "@tiptap/extension-placeholder";
import { useAui, useAuiState } from "@assistant-ui/react";
import { File, Folder, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { projectPrompt } from "@/features/chat/prompt-document";
import { ReferenceButton } from "@/features/chat/ReferenceInspector";
import { objectNode } from "@/features/chat/semantic-objects";
import { LocalPathContext, PromptProjectionContext, useChatDraft } from "@/features/chat/draft-context";
import {SemanticMentionPicker} from './semantic-mention';
import {assertImageFile,IMAGE_COUNT,IMAGE_TOTAL_BYTES} from '@/features/chat/message-content';

const plainDocument = (value: string): JSONContent => ({ type: "doc", content: value.split("\n").map(text => ({ type: "paragraph", content: text ? [{ type: "text", text }] : [] })) });
const PromptEditorState = createContext({ disabled: false });

function PromptField({ node, updateAttributes, deleteNode, editor, getPos }: NodeViewProps) {
  const { disabled } = useContext(PromptEditorState);
  const picker = useContext(LocalPathContext);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trigger = useRef<HTMLButtonElement>(null);
  const returnFocus = useRef(false);
  useEffect(() => { if (!busy && returnFocus.current) { returnFocus.current = false; trigger.current?.focus(); } }, [busy]);
  const { kind, placeholder, value, label } = node.attrs;
  function updateReference(include?: string) {
    if (disabled || editor.isDestroyed || !editor.isEditable) return;
    // One URI corresponds to one context slot even if it occurs twice.
    const tr = editor.state.tr;
    editor.state.doc.descendants((item, pos) => {
      if (item.type.name === "promptField" && item.attrs.kind === "object" && item.attrs.object.path === node.attrs.object.path)
        tr.setNodeMarkup(pos, undefined, {...item.attrs, object: {...item.attrs.object, include}});
    });
    if (tr.docChanged) editor.view.dispatch(tr);
  }
  async function choose() {
    setBusy(true); setError("");
    try { const path = await picker.pick(kind); if (path !== null) updateAttributes({ value: path }); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not choose a local path."); }
    finally { returnFocus.current = true; setBusy(false); }
  }
  return <NodeViewWrapper as="span" className="prompt-field" contentEditable={false} data-kind={kind} data-filled={Boolean(value)}>
    {kind === "object" ? <ReferenceButton target={{draft: node.attrs.object, label,
      updateReference: disabled ? undefined : updateReference,
      currentInclude: () => projectPrompt(editor.getJSON()).fields.find(f =>
        f.object.path === node.attrs.object.path && f.object.include)?.object.include}} />
     : kind === "reference" || kind === "semantic" ? <span className="prompt-reference" title={value} aria-label={kind==='semantic'?`Semantic asset: ${value}`:label||undefined}>{kind==='semantic'?`@${label||value}`:value}</span> : kind === "input" ? <Input aria-label={label || placeholder} placeholder={placeholder} value={value} disabled={disabled}
      style={{ width: `${Math.min(36, Math.max(14, String(value || placeholder).length + 1))}ch` }}
      onChange={event => updateAttributes({ value: event.target.value })}
      onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }} />
      : <Button ref={trigger} type="button" size="sm" variant="outline" className="prompt-path" title={value || placeholder}
        aria-label={value ? `Change local ${kind}: ${value}` : placeholder} disabled={disabled || busy || !picker.available} onClick={choose}>
        {kind === "directory" ? <Folder size={13} /> : <File size={13} />}<span>{busy ? "Choosing…" : value || placeholder}</span>
      </Button>}
    <Button type="button" size="icon-sm" variant="ghost" className="prompt-remove" aria-label={`Remove ${placeholder}`} disabled={disabled || busy} onClick={()=>{
      const pos=getPos();
      deleteNode();
      if (kind==="object" && typeof pos==="number" && !editor.isDestroyed) {
        editor.commands.setTextSelection(pos);
        editor.view.focus();
      }
    }}><X size={11} /></Button>
    {(kind === "file" || kind === "directory") && !picker.available && <span role="status" className="prompt-path-error">Update Recruitment Superpower to choose local paths.</span>}
    {error && <span role="alert" className="prompt-path-error">{error}</span>}
  </NodeViewWrapper>;
}

const PromptFieldNode = Node.create({
  name: "promptField", group: "inline", inline: true, atom: true,
  addAttributes: () => ({ object: { default: null, rendered: false }, id: { default: "" }, kind: { default: "input" }, placeholder: { default: "Enter a value" }, label: { default: "" }, value: { default: "" } }),
  // Pasted HTML must never manufacture an object or a local file field.
  parseHTML: () => [],
  renderHTML: ({ HTMLAttributes }) => ["span", mergeAttributes(HTMLAttributes, { "data-prompt-field": "" })],
  renderText: ({ node }) => String(node.attrs.value ?? ""),
  addNodeView: () => ReactNodeViewRenderer(PromptField, { as: "span" }),
});

export function StructuredPromptInput({ autoFocus }: { autoFocus?: boolean }) {
  const aui = useAui();
  const text = useAuiState(state => state.composer.text);
  const disabled = useAuiState(state => state.thread.isDisabled || state.thread.isRunning);
  const draft = useChatDraft();
  const projection = useContext(PromptProjectionContext);
  const [attachmentError,setAttachmentError]=useState('');
  const [mention,setMention]=useState<{from:number;to:number}|null>(null);
  async function addImages(files:File[]){
    if(disabled)return;
    try{
      const current=aui.composer().getState().attachments;
      if(current.length+files.length>IMAGE_COUNT)throw new Error('Send up to 4 images at a time.');
      files.forEach(assertImageFile);
      if(files.reduce((total,file)=>total+file.size,0)+current.reduce((total,item)=>total+(item.file?.size??0),0)>IMAGE_TOTAL_BYTES)throw new Error('Images must total 20 MB or less.');
      for(const file of files)await aui.composer().addAttachment(file);
      setAttachmentError('');
    }catch(error){setAttachmentError(error instanceof Error?error.message:'Could not attach this image.');}
  }
  const projected = useRef(text);
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: false, bulletList: false, orderedList: false, listItem: false, blockquote: false, codeBlock: false, horizontalRule: false, bold: false, italic: false, strike: false, code: false, link: false, underline: false }), Placeholder.configure({ placeholder: "Send a message…" }), PromptFieldNode],
    content: (projection?.current?.text === text ? projection.current.document : plainDocument(text)), autofocus: autoFocus ? "end" : false,
    editorProps: {
      attributes: { role: "textbox", "aria-label": "Message input", "aria-multiline": "true", class: "structured-prompt-editor" },
      handleTextInput(view, from, to, text) {
        if (text !== "@" || /[a-z0-9._+-]$/i.test(view.state.doc.textBetween(Math.max(0,from-1),from))) return false;
        // Own the trigger transaction before focus moves to the picker.
        view.dispatch(view.state.tr.insertText(text, from, to));
        setMention({from, to:from+1});
        return true;
      },
      handlePaste(_view,event){
        const files=Array.from(event.clipboardData?.files??[]);
        if(!files.length)return false;
        event.preventDefault();void addImages(files);return true;
      },
      handleDrop(_view,event){
        const files=Array.from(event.dataTransfer?.files??[]);
        if(!files.length)return false;
        event.preventDefault();void addImages(files);return true;
      },
    },
    onUpdate: ({ editor }) => {
      const next = projectPrompt(editor.getJSON());
      if (projection) projection.current = next.fields.length ? next : null;
      projected.current = next.text;
      aui.composer().setText(next.text);
    },
  });
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);
  useEffect(() => {
    if (editor && text !== projected.current) { projected.current = text; editor.commands.setContent(projection?.current?.text === text ? projection.current.document : plainDocument(text), { emitUpdate: false }); }
  }, [editor, text]);
  useEffect(() => {
    if (!editor || !draft.pending || disabled) return;
    const { id, document } = draft.pending;
    const previousFields = editor.view.dom.querySelectorAll('.prompt-field input').length;
    const inline = document.content?.[0]?.content;
    if (inline?.length && inline.every(item=>item.attrs?.kind==="object")) {
      const {from,to} = editor.state.selection;
      const before = editor.state.doc.textBetween(Math.max(0,from-1),from,"\n","@");
      const after = editor.state.doc.textBetween(to,Math.min(to+1,editor.state.doc.content.size),"\n","@");
      const space = {type:"text",text:" "};
      editor.chain().focus().insertContent([
        ...(before && !/\s$/.test(before) ? [space] : []), ...inline,
        ...(!/^[\s.,!?，。！？]/.test(after) ? [space] : []),
      ]).run();
    } else editor.chain().focus("end").insertContent(document.content ?? []).run();
    draft.consumed(id);
    requestAnimationFrame(() => {
      if (!editor.isDestroyed) editor.view.dom.querySelectorAll<HTMLInputElement>('.prompt-field input')[previousFields]?.focus();
    });
  }, [editor, disabled, draft.pending?.id]);
  function finishMention(action: "close" | "erase" | "insert", object?: Parameters<typeof objectNode>[0]) {
    if (!mention || !editor || editor.isDestroyed) return;
    setMention(null);
    const {from, to} = mention;
    if (to > editor.state.doc.content.size || editor.state.doc.textBetween(from, to) !== "@") return;
    if (action === "insert" && object) {
      editor.chain().insertContentAt(mention, [objectNode(object), {type:"text",text:" "}])
        .setTextSelection(from + 2).run();
    } else if (action === "erase") editor.commands.deleteRange(mention);
    // Let ProseMirror restore its exact selection. Native focus restoration
    // can move the caret to the beginning of a wrapped row of inline atoms.
    const caret = editor.state.selection.from;
    requestAnimationFrame(() => {
      if (editor.isDestroyed || !editor.isEditable) return;
      editor.commands.setTextSelection(caret);
      editor.view.focus();
    });
  }
  return <PromptEditorState.Provider value={{ disabled }}><div className="structured-prompt-input" onKeyDownCapture={event => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && event.target instanceof HTMLElement && event.target.isContentEditable) {
      // Handle submission before ProseMirror can split the paragraph.
      event.preventDefault(); event.stopPropagation();
      if (!disabled && aui.composer().getState().canSend) aui.composer().send();
    }
  }}><EditorContent editor={editor} />
    {attachmentError&&<p role="alert" className="px-2 text-sm text-destructive">{attachmentError}</p>}
    {mention&&editor&&!disabled&&<SemanticMentionPicker anchor={editor.view.dom}
      onClose={()=>finishMention("close")}
      onErase={()=>finishMention("erase")}
      onSelect={object=>finishMention("insert", object)}
    />}
  </div></PromptEditorState.Provider>;
}
