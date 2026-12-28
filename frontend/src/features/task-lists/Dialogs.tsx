import { Plus, Trash2 } from "lucide-react";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SemanticControl } from "@/components/semantic-control";
import { choice, text } from "@/lib/pages/fields";
import { Cell, Chip } from "./Cells";
import { fieldTypes } from "./schema";
import { color, colors, type Field, type Option, type Edit } from "./model";
import type { Controller } from "./use-tasks";

const newOption = (index: number) => ({
  name: "Option " + (index + 1),
  id: "option_" + crypto.randomUUID(),
  color: colors[index % colors.length],
});
export const newField = (): Field => ({ id: "field_" + crypto.randomUUID(), type: "text", name: "" });
function changeType(field: Field, type: Field["type"]): Field {
  const { id, name, required } = field;
  return {
    id,
    name,
    type,
    required,
    ...(type.endsWith("_select")
      ? { options: field.options ?? [newOption(0), newOption(1)] }
      : type === "identity"
        ? { accepts: ["member", "agent"] as Field["accepts"] }
        : {}),
  };
}
function FieldSettings({
  field,
  locked,
  change,
}: {
  field: Field;
  locked: boolean;
  change: (f: Field) => void;
}) {
  const options = field.options ?? [];
  const setOptions = (options: Option[]) => change({ ...field, options });
  const update = (i: number, v: Partial<Option>) =>
    setOptions(options.map((o, j) => (i === j ? { ...o, ...v } : o)));
  return (
    <>
      <div>
        Field name
        <SemanticControl
          field={text("Field name")}
          value={field.name}
          autoFocus
          change={(name) => change({ ...field, name: String(name) })}
        />
      </div>
      <div>
        Field type
        <SemanticControl
          required
          field={choice("Field type", fieldTypes, "text")}
          value={field.type}
          disabled={locked}
          change={(type) => change(changeType(field, type as Field["type"]))}
        />
      </div>
      <label className="flex items-center gap-2">
        <SemanticControl
          field={{ type: "boolean", description: "Required" }}
          value={!!field.required}
          change={(required) => change({ ...field, required: !!required })}
        />
        Required
      </label>
      {field.type === "identity" && (
        <div>
          Allow
          <SemanticControl
            required
            field={choice("Allow", { both: "People and agents", member: "People", agent: "Agents" }, "both")}
            value={field.accepts?.length === 1 ? field.accepts[0] : "both"}
            change={(v) =>
              change({ ...field, accepts: v === "both" ? ["member", "agent"] : [v as "member" | "agent"] })
            }
          />
        </div>
      )}
      {field.options && (
        <div className="grid gap-2">
          <strong>Options</strong>
          {options.map((o, i) => (
            <div key={o.id} className="flex min-w-0 gap-2 items-center">
              <Input
                type="color"
                aria-label={"Color for option " + (i + 1)}
                value={color(o, i)}
                className="size-8 p-0.5 shrink-0"
                onChange={(e) => update(i, { color: e.target.value })}
              />
              <div className="min-w-0 flex-1">
                <SemanticControl
                  field={text("Option " + (i + 1))}
                  value={o.name}
                  change={(name) => update(i, { name: String(name) })}
                />
              </div>
              <span className="max-w-20 truncate">
                <Chip option={o} index={i} />
              </span>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={options.length === 1}
                aria-label={"Remove option " + (i + 1)}
                onClick={() => setOptions(options.filter((x) => x !== o))}
              >
                <Trash2 />
              </Button>
            </div>
          ))}
          <Button
            variant="ghost"
            disabled={options.length >= 100}
            onClick={() => setOptions([...options, newOption(options.length)])}
          >
            <Plus />
            Add option
          </Button>
        </div>
      )}
    </>
  );
}
export const captions = {
  add_field: "Add field",
  update_field: "Edit field",
  rename_list: "Rename task list",
  share: "Share task list",
  archive: "Archive task list",
  remove_task: "Remove task",
  add_task: "Add task",
};
export type Mode = keyof typeof captions;
export function EditDialog({
  ctrl,
  mode,
  trigger,
  close,
  added,
}: {
  ctrl: Controller;
  mode: Mode;
  trigger: HTMLElement | null;
  close: () => void;
  added: (id: string) => void;
}) {
  const { form, snapshot, edit, stage, commit } = ctrl;
  if (!snapshot) return null;
  const f = form.view.params.properties;
  const sharing = mode === "share";
  const field = edit?.field ?? (mode === "update_field" ? (edit?.changes as Field) : undefined);
  const revision = Number(form.values.expectedRevision);
  const draft = (entry: Edit) => stage(entry, revision);
  const destructive = mode === "archive" || mode === "remove_task";
  async function save() {
    const result = await commit(mode);
    if (result) {
      if (result.taskId && mode === "add_task") added(result.taskId);
      close();
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v: boolean) => {
        if (!v && !form.pending) close();
      }}
    >
      <DialogContent finalFocus={trigger} className="docs-dialog tasks-dialog">
        <DialogTitle className="font-semibold">{captions[mode]}</DialogTitle>
        {field && (
          <FieldSettings
            field={field}
            locked={Object.values(snapshot.list.roles).includes(field.id)}
            change={(next) => draft(mode === "update_field" ? { ...edit, changes: next } : { field: next })}
          />
        )}
        {mode === "rename_list" && (
          <SemanticControl
            field={text("Task list title")}
            value={edit?.title ?? ""}
            autoFocus
            change={(title) => draft({ ...edit, title: String(title) })}
          />
        )}
        {mode === "add_task" &&
          edit?.values &&
          snapshot.list.fields.map((f) => (
            <div key={f.id}>
              <strong>
                {f.name}
                {f.required ? " *" : ""}
              </strong>
              <div className="border rounded-md">
                <Cell creating item={{ id: "", values: edit.values! }} field={f} ctrl={ctrl} />
              </div>
            </div>
          ))}
        {mode === "archive" && (
          <p>Move this list to the archive? Collaborators lose access until you restore it.</p>
        )}
        {mode === "remove_task" && (
          <p>
            Remove “
            {String((edit?.expected as Record<string, unknown>)?.[snapshot.list.roles.title] ?? "this task")}”
            from this list?
          </p>
        )}
        {sharing && (
          <>
            <div>
              Person
              <SemanticControl
                field={f.personId}
                value={form.values.personId}
                change={(personId) => form.change({ personId })}
                disabled={form.pending}
              />
            </div>
            <div>
              Access
              <SemanticControl
                field={f.role}
                value={form.values.role}
                change={(role) => form.change({ role })}
                disabled={form.pending}
              />
            </div>
            <div className="grid gap-1">
              {snapshot.members.map((m) => (
                <Button
                  key={m.userId}
                  className="justify-between"
                  disabled={m.role === "owner"}
                  variant="ghost"
                  onClick={() => form.change({ personId: m.userId, role: m.role })}
                >
                  <span className="truncate">{m.name}</span>
                  <span className="text-muted-foreground capitalize">{m.role}</span>
                </Button>
              ))}
            </div>
          </>
        )}
        {form.error && (
          <p role="alert" className="text-destructive">
            {form.error}
          </p>
        )}
        <DialogFooter className="gap-2">
          <Button disabled={form.pending} variant="ghost" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={
              form.pending ||
              (sharing && !form.values.personId) ||
              (!!field && (!field.name.trim() || field.options?.some((o) => !o.name.trim()))) ||
              (mode === "rename_list" && !edit?.title?.trim())
            }
            variant={destructive ? "destructive" : "default"}
            onClick={() => void save()}
          >
            {destructive
              ? mode === "archive"
                ? "Archive"
                : "Remove"
              : mode === "add_task"
                ? "Add task"
                : "Save"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
