import { useState, type ReactNode } from "react";
import { useEditorState, type Editor } from "@tiptap/react";
import {
  Bold,
  Code,
  CodeXml,
  Columns3,
  Eraser,
  Italic,
  Link2,
  Link2Off,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Rows3,
  Strikethrough,
  Table2,
  TextCursorInput,
  Trash2,
  Underline,
  Undo2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/omni/ui/select";

function Tool({
  title,
  active,
  disabled,
  children,
  run,
}: {
  title: string;
  active?: boolean;
  disabled?: boolean;
  children: ReactNode;
  run: (button: HTMLButtonElement) => void;
}) {
  return (
    <Button
      type="button"
      size="icon-sm"
      variant="ghost"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={(event) => run(event.currentTarget)}
    >
      {children}
    </Button>
  );
}

function TableTools({ editor, active }: { editor: Editor; active: boolean }) {
  const [open, setOpen] = useState(false);
  const command = (apply: () => boolean) => {
    setOpen(false);
    apply();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button type="button" size="icon-sm" variant="ghost" title="Table" aria-label="Table" />}
      >
        <Table2 />
      </PopoverTrigger>
      <PopoverContent align="end" className="docs-popover">
        {active ? (
          <>
            <Button variant="ghost" onClick={() => command(() => editor.chain().focus().addRowAfter().run())}>
              <Rows3 />
              Add row below
            </Button>
            <Button
              variant="ghost"
              onClick={() => command(() => editor.chain().focus().addColumnAfter().run())}
            >
              <Columns3 />
              Add column right
            </Button>
            <Button variant="ghost" onClick={() => command(() => editor.chain().focus().deleteRow().run())}>
              <Minus />
              Delete row
            </Button>
            <Button
              variant="ghost"
              onClick={() => command(() => editor.chain().focus().deleteColumn().run())}
            >
              <Minus />
              Delete column
            </Button>
            <Button variant="ghost" onClick={() => command(() => editor.chain().focus().deleteTable().run())}>
              <Trash2 />
              Delete table
            </Button>
          </>
        ) : (
          <>
            {[2, 3, 4].map((cols) => (
              <Button
                key={cols}
                variant="ghost"
                onClick={() =>
                  command(() =>
                    editor.chain().focus().insertTable({ rows: 3, cols, withHeaderRow: true }).run(),
                  )
                }
              >
                <Table2 />3 rows × {cols} columns
              </Button>
            ))}
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

const styles = ["Body", "Heading 1", "Heading 2", "Heading 3", "Heading 4", "Heading 5", "Heading 6"];
const marks = [
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "link",
  "bulletList",
  "orderedList",
  "taskList",
  "blockquote",
  "table",
  "codeBlock",
];

export function SelectionTools({ editor }: { editor: Editor }) {
  const active = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
    }),
  });
  return (
    <span className="docs-selection-tools">
      <Tool title="Bold selection" active={active.bold} run={() => editor.chain().focus().toggleBold().run()}>
        <Bold />
      </Tool>
      <Tool
        title="Italic selection"
        active={active.italic}
        run={() => editor.chain().focus().toggleItalic().run()}
      >
        <Italic />
      </Tool>
      <Tool
        title="Underline selection"
        active={active.underline}
        run={() => editor.chain().focus().toggleUnderline().run()}
      >
        <Underline />
      </Tool>
    </span>
  );
}

export function Toolbar({
  insert,
  editor,
  show,
}: {
  editor: Editor;
  insert: ReactNode;
  show: (name: "link" | "edit", button: HTMLButtonElement) => void;
}) {
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      active: Object.fromEntries(marks.map((name) => [name, editor.isActive(name)])),
      level: String(editor.getAttributes("heading").level ?? 0),
      undo: editor.can().undo(),
      redo: editor.can().redo(),
    }),
  });
  const { active } = state;
  return (
    <div className="docs-toolbar" role="group" aria-label="Text formatting">
      <div className="docs-toolbar-inner">
        {insert}
        <i />
        <Tool title="Undo" disabled={!state.undo} run={() => editor.chain().focus().undo().run()}>
          <Undo2 />
        </Tool>
        <Tool title="Redo" disabled={!state.redo} run={() => editor.chain().focus().redo().run()}>
          <Redo2 />
        </Tool>
        <i />
        <Select
          value={state.level}
          onValueChange={(value) => {
            const chain = editor.chain().focus();
            if (value === "0") chain.setParagraph().run();
            else chain.setHeading({ level: Number(value) as 1 | 2 | 3 | 4 | 5 | 6 }).run();
          }}
        >
          <SelectTrigger aria-label="Paragraph style" className="docs-text-style">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {styles.map((style, index) => (
              <SelectItem key={style} value={String(index)}>
                {style}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <i />
        <Tool title="Bold" active={active.bold} run={() => editor.chain().focus().toggleBold().run()}>
          <Bold />
        </Tool>
        <Tool title="Italic" active={active.italic} run={() => editor.chain().focus().toggleItalic().run()}>
          <Italic />
        </Tool>
        <Tool
          title="Underline"
          active={active.underline}
          run={() => editor.chain().focus().toggleUnderline().run()}
        >
          <Underline />
        </Tool>
        <Tool
          title="Strikethrough"
          active={active.strike}
          run={() => editor.chain().focus().toggleStrike().run()}
        >
          <Strikethrough />
        </Tool>
        <Tool title="Inline code" active={active.code} run={() => editor.chain().focus().toggleCode().run()}>
          <Code />
        </Tool>
        <Tool title="Insert link" active={active.link} run={(button) => show("link", button)}>
          <Link2 />
        </Tool>
        {active.link && (
          <Tool
            title="Remove link"
            run={() => editor.chain().focus().extendMarkRange("link").unsetLink().run()}
          >
            <Link2Off />
          </Tool>
        )}
        <i />
        <Tool
          title="Bulleted list"
          active={active.bulletList}
          run={() => editor.chain().focus().toggleBulletList().run()}
        >
          <List />
        </Tool>
        <Tool
          title="Numbered list"
          active={active.orderedList}
          run={() => editor.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered />
        </Tool>
        <Tool
          title="Checklist"
          active={active.taskList}
          run={() => editor.chain().focus().toggleTaskList().run()}
        >
          <ListChecks />
        </Tool>
        <Tool
          title="Quote"
          active={active.blockquote}
          run={() => editor.chain().focus().toggleBlockquote().run()}
        >
          <Quote />
        </Tool>
        <Tool
          title="Code block"
          active={active.codeBlock}
          run={() => editor.chain().focus().toggleCodeBlock().run()}
        >
          <CodeXml />
        </Tool>
        <Tool title="Divider" run={() => editor.chain().focus().setHorizontalRule().run()}>
          <Minus />
        </Tool>
        <TableTools editor={editor} active={active.table} />
        <i />
        <Tool title="Clear formatting" run={() => editor.chain().focus().unsetAllMarks().clearNodes().run()}>
          <Eraser />
        </Tool>
        <Tool title="Insert or replace text" run={(button) => show("edit", button)}>
          <TextCursorInput />
        </Tool>
      </div>
    </div>
  );
}
