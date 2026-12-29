import { useEffect, useRef, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { SemanticControl } from "@/components/semantic-control";
import { text, temporal } from "@/lib/pages/fields";
import { PersonAvatar } from "../workspace/PersonAvatar";
import {
  color,
  display,
  personName,
  type Field,
  type Cells,
  type Item,
  type Value,
  type Identity,
  type Option,
  type Edit,
} from "./model";
import { lookup, type Choice, type Controller } from "./use-tasks";

export function Chip({ option, index }: { option: Option; index: number }) {
  const bg = color(option, index);
  const rgb = [1, 3, 5].map((i) => parseInt(bg.slice(i, i + 2), 16));
  return (
    <span
      className="task-chip"
      style={{
        backgroundColor: bg,
        color: rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114 < 142 ? "#fff" : "#1f2937",
      }}
    >
      {option.name}
    </span>
  );
}
function Person({ person }: { person: Identity }) {
  const avatar = person.avatarUrl;
  return (
    <span className="task-person">
      <PersonAvatar
        name={personName(person)}
        size={20}
        src={avatar && /^(?:https:\/\/|\/(?!\/))/.test(avatar) ? avatar : null}
      />
      <span className="truncate">{personName(person)}</span>
    </span>
  );
}
function IdentityPicker({
  id,
  field,
  save,
  ctrl,
}: {
  id: string;
  field: Field;
  save: (value: Value) => void;
  ctrl: Controller;
}) {
  const { form } = ctrl;
  const query = String(form.values.query);
  const [results, setResults] = useState<Choice[]>();
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    setResults(undefined);
    const timer = setTimeout(
      () =>
        void lookup(id, field.id, query, controller.signal)
          .then((r) => {
            if (!controller.signal.aborted) setResults(r.items);
          })
          .catch((e) => {
            if (!controller.signal.aborted) setError(e.message);
          }),
      query ? 180 : 0,
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [id, field.id, query]);
  const members: Choice[] =
    query.trim() || !ctrl.snapshot || (field.accepts && !field.accepts.includes("member"))
      ? []
      : ctrl.snapshot.members.map((m) => ({
          label: m.name,
          value: { type: "member", id: m.userId, name: m.name },
        }));
  const matches = [...members, ...(results ?? [])];
  return (
    <>
      <Combobox.Root<Choice>
        inline
        items={matches}
        filter={null}
        inputValue={query}
        onInputValueChange={(query, d) => {
          if (d.reason === "input-change") form.change({ query });
        }}
        itemToStringLabel={(p) => p.label}
        itemToStringValue={(p) => p.value.type + p.value.id}
        onValueChange={(p) => {
          if (p) save(p.value);
        }}
      >
        <Combobox.Input
          autoFocus
          render={<Input />}
          aria-label="Find people"
          placeholder="Find people or agents"
          maxLength={200}
        />
        <Combobox.List className="max-h-56 overflow-auto">
          {(item: Choice) => (
            <Combobox.Item
              key={item.value.type + item.value.id}
              value={item}
              className="flex items-center justify-between gap-1 rounded-md p-1.5 cursor-default data-highlighted:bg-muted"
            >
              <Person person={item.value} />
              <span className="text-xs text-muted-foreground truncate">
                {item.value.type === "agent" ? "Agent" : item.value.username}
              </span>
            </Combobox.Item>
          )}
        </Combobox.List>
      </Combobox.Root>
      {error ? (
        <p role="alert" className="text-destructive">
          {error}
        </p>
      ) : !results ? (
        <p>Searching…</p>
      ) : (
        !matches.length && <p>No matches</p>
      )}
      {!field.required && (
        <Button variant="ghost" onClick={() => save(null)}>
          Clear
        </Button>
      )}
    </>
  );
}
function scalar(f: Field) {
  if (f.type === "number") return { type: ["number", "null"], description: f.name, default: null };
  return text(f.name, 10000, { ui: { label: f.name, widget: "textarea" } });
}
type CellProps = {
  field: Field;
  item: Item;
  ctrl: Controller;
  creating?: boolean;
};

function InlineValue({ field, item, ctrl, creating, cellKey }: CellProps & { cellKey: string }) {
  const { form, edit, stage, snapshot, writes, dismissWrite, saveCell } = ctrl;
  const key = field.id;
  const value = item.values[key] ?? null;
  const write = writes[cellKey];
  const trigger = useRef<HTMLButtonElement>(null);
  const cancel = useRef(false);
  const [active, setActive] = useState(false);
  const activeEdit =
    active && edit?.taskId === item.id && Object.hasOwn(edit.changes ?? {}, key) ? edit : undefined;
  const draft = activeEdit ?? write?.edit;
  const shown = draft ? (draft.changes as Cells)[key] : value;
  const revision = Number(form.values.expectedRevision);

  function start() {
    if (active || creating || form.pending || (write && !write.error)) return;
    cancel.current = false;
    setActive(true);
    stage(
      write?.edit ?? { taskId: item.id, expected: { [key]: value }, changes: { [key]: value } },
      write?.revision ?? snapshot!.revision,
    );
  }
  function finish() {
    if (creating || !active) return;
    setActive(false);
    const next = shown === "" ? null : shown;
    const original = (activeEdit?.expected as Cells | undefined)?.[key];
    if (cancel.current || !activeEdit || next === (original === "" ? null : original)) {
      stage();
      dismissWrite(cellKey);
      return;
    }
    void saveCell(cellKey, { ...activeEdit, changes: { [key]: next } }, revision);
  }
  if (!creating && !active && !write?.error)
    return (
      <Button
        ref={trigger}
        variant="ghost"
        className="task-cell"
        aria-label={"Edit " + field.name}
        title={display(field, shown)}
        aria-busy={!!write}
        onClick={start}
      >
        <span className="truncate">{display(field, shown)}</span>
      </Button>
    );
  return (
    <div
      className="task-inline"
      onFocus={start}
      onBlur={finish}
      onKeyDown={(e) => {
        if (creating || e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (e.key !== "Escape" && (e.key !== "Enter" || e.shiftKey)) return;
        e.preventDefault();
        e.stopPropagation();
        cancel.current = e.key === "Escape";
        (e.target as HTMLElement).blur();
        requestAnimationFrame(() => trigger.current?.focus({ preventScroll: true }));
      }}
    >
      <SemanticControl
        field={scalar(field)}
        value={shown ?? ""}
        autoFocus={active}
        disabled={creating && form.pending}
        change={(v) => {
          if (creating) stage({ values: { ...item.values, [key]: v as Value } }, revision);
          else if (activeEdit) stage({ ...activeEdit, changes: { [key]: v as Value } }, revision);
        }}
      />
      {write?.error && (
        <p role="alert" className="task-cell-error">
          {write.error}
        </p>
      )}
    </div>
  );
}
export function Cell({ field, item, ctrl, creating = false }: CellProps) {
  const { snapshot, form, stage, writable, saveCell, writes } = ctrl;
  const [open, setOpen] = useState(false);
  const key = field.id;
  const cellKey = item.id + ":" + key;
  const write = writes[cellKey];
  const busy = form.pending || Boolean(write && !write.error);
  const value = item.values[key] ?? null;
  const label = "Edit " + field.name;
  const selection = field.options;
  const multi = field.type === "multi_select";
  const base = useRef<{ value: Value; revision: number } | null>(null);
  function capture() {
    base.current = { value, revision: snapshot!.revision };
  }
  function handle(next: boolean) {
    setOpen(next);
    if (next) {
      capture();
      if (field.type === "identity") form.change({ fieldId: key, query: "" });
    }
  }
  async function save(v: Value) {
    if (!writable || busy) return;
    if (creating) {
      stage({ values: { ...item.values, [key]: v } }, Number(form.values.expectedRevision));
      if (!multi) setOpen(false);
      return;
    }
    const before = base.current ?? { value, revision: snapshot!.revision };
    const result = await saveCell(
      cellKey,
      { taskId: item.id, expected: { [key]: before.value }, changes: { [key]: v } },
      before.revision,
    );
    if (result) {
      base.current = multi ? { value: v, revision: result.revision } : null;
      if (!multi) setOpen(false);
    }
  }
  const selected = Array.isArray(value) ? value : [value];
  const content = selection ? (
    <span className="task-pills">
      {selection.map((o, i) => selected.includes(o.id) && <Chip key={o.id} option={o} index={i} />)}
    </span>
  ) : field.type === "identity" && value && typeof value === "object" && !Array.isArray(value) ? (
    <Person person={value} />
  ) : (
    <span className="truncate">{display(field, value)}</span>
  );
  if (field.type === "boolean")
    return (
      <div className="px-3">
        <SemanticControl
          disabled={!writable || busy}
          field={{ type: "boolean", description: field.name, ui: { widget: "checkbox", label: field.name } }}
          value={value === true}
          change={(v) => void save(v === true)}
        />
      </div>
    );
  if (!writable) return <div className="task-read">{content}</div>;
  if (field.type === "text" || field.type === "number")
    return <InlineValue field={field} item={item} ctrl={ctrl} creating={creating} cellKey={cellKey} />;
  if (field.type === "date")
    return (
      <div
        className="task-date"
        onClickCapture={(e) => {
          if ((e.target as Element).closest('[aria-haspopup="dialog"]')) capture();
        }}
      >
        <SemanticControl
          field={temporal(label, "date")}
          value={value ?? ""}
          disabled={busy}
          change={(v) => void save(v === "" ? null : (v as Value))}
        />
      </div>
    );
  if (selection) {
    const options = (
      <>
        <SelectTrigger aria-label={label} className="task-cell">
          {content}
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false} className="min-w-52">
          {selection.map((o, i) => (
            <SelectItem key={o.id} value={o.id} disabled={busy} label={o.name}>
              <Chip option={o} index={i} />
            </SelectItem>
          ))}
          {!field.required && (
            <SelectItem value="" disabled={busy}>
              Clear
            </SelectItem>
          )}
        </SelectContent>
      </>
    );
    return multi ? (
      <Select<string, true>
        multiple
        open={open}
        onOpenChange={handle}
        value={Array.isArray(value) ? value : []}
        onValueChange={(v) => {
          if (v.includes("")) {
            void save([]);
            setOpen(false);
          } else void save(v);
        }}
      >
        {options}
      </Select>
    ) : (
      <Select<string>
        open={open}
        onOpenChange={handle}
        value={typeof value === "string" ? value : null}
        onValueChange={(v) => void save(v || null)}
      >
        {options}
      </Select>
    );
  }
  return (
    <Popover open={open} onOpenChange={handle}>
      <PopoverTrigger
        render={
          <Button variant="ghost" aria-label={label} title={display(field, value)} className="task-cell" />
        }
      >
        {content}
      </PopoverTrigger>
      <PopoverContent align="start" className="task-popup">
        <PopoverTitle className="sr-only">{field.name}</PopoverTitle>
        <IdentityPicker id={snapshot!.list.id} field={field} ctrl={ctrl} save={(v) => void save(v)} />
      </PopoverContent>
    </Popover>
  );
}
