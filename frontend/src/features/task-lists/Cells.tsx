import { useEffect, useState } from "react";
import { Combobox } from "@base-ui/react/combobox";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverTrigger, PopoverContent, PopoverTitle } from "@/components/ui/popover";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { SemanticControl } from "@/components/semantic-control";
import { PortalRootProvider } from "@/components/omni/portal";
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
  if (f.type === "date") return temporal(f.name, "date");
  if (f.type === "number") return { type: ["number", "null"], description: f.name, default: null };
  return text(f.name, 10000, { ui: { label: f.name, widget: "textarea" } });
}
export function Cell({
  field,
  item,
  ctrl,
  creating = false,
}: {
  field: Field;
  item: Item;
  ctrl: Controller;
  creating?: boolean;
}) {
  const { snapshot, form, stage, edit, writable, commit } = ctrl;
  const [open, setOpen] = useState(false);
  const [portal, setPortal] = useState<HTMLDivElement | null>(null);
  const key = field.id;
  const value = item.values[key] ?? null;
  const label = "Edit " + field.name;
  const selection = field.options;
  const multi = field.type === "multi_select";
  const [base, setBase] = useState<{ value: Value; revision: number }>();
  const current = creating ? edit?.values : edit?.taskId === item.id ? (edit.changes as Cells) : undefined;
  const draft = current && Object.hasOwn(current, key) ? current[key] : value;
  const patch = (v: Value): Edit =>
    creating
      ? { values: { ...item.values, [key]: v } }
      : {
          taskId: item.id,
          expected: { [key]: base?.value === undefined ? value : base.value },
          changes: { [key]: v },
        };
  function handle(next: boolean) {
    setOpen(next);
    if (next) {
      setBase({ value, revision: snapshot!.revision });
      if (field.type === "identity") form.change({ fieldId: key, query: "" });
      else if (!selection && !creating)
        stage({ taskId: item.id, expected: { [key]: value }, changes: { [key]: value } });
    } else if (
      !creating &&
      edit?.taskId === item.id &&
      current &&
      Object.hasOwn(current, key) &&
      !form.pending
    )
      stage();
  }
  async function save(v: Value) {
    if (!writable || form.pending) return;
    if (creating) {
      stage(patch(v), Number(form.values.expectedRevision));
      if (!multi) setOpen(false);
      return;
    }
    const result = await commit("update_task", patch(v), base?.revision ?? snapshot!.revision);
    if (result) {
      if (multi) setBase({ value: v, revision: result.revision });
      else setBase(undefined);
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
          disabled={!writable || form.pending}
          field={{ type: "boolean", description: field.name, ui: { widget: "checkbox", label: field.name } }}
          value={value === true}
          change={(v) => void save(v === true)}
        />
      </div>
    );
  if (!writable) return <div className="task-read">{content}</div>;
  if (selection) {
    const options = (
      <>
        <SelectTrigger aria-label={label} className="task-cell">
          {content}
        </SelectTrigger>
        <SelectContent align="start" alignItemWithTrigger={false} className="min-w-52">
          {selection.map((o, i) => (
            <SelectItem key={o.id} value={o.id} disabled={form.pending} label={o.name}>
              <Chip option={o} index={i} />
            </SelectItem>
          ))}
          {!field.required && (
            <SelectItem value="" disabled={form.pending}>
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
      <PopoverContent
        ref={setPortal}
        align="start"
        className="task-popup"
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && field.type === "text") {
            e.preventDefault();
            void save(draft);
          }
        }}
      >
        <PortalRootProvider el={portal}>
          <PopoverTitle>{field.name}</PopoverTitle>
          {field.type === "identity" ? (
            <IdentityPicker id={snapshot!.list.id} field={field} ctrl={ctrl} save={(v) => void save(v)} />
          ) : (
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void save(draft === "" ? null : draft);
              }}
            >
              <SemanticControl
                field={scalar(field)}
                value={draft ?? ""}
                autoFocus={field.type !== "date"}
                change={(v) => stage(patch(v as Value), base?.revision)}
                disabled={form.pending}
              />
              <div className="flex justify-end gap-2">
                <Button variant="ghost" type="button" onClick={() => handle(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={form.pending}>
                  Save
                </Button>
              </div>
            </form>
          )}
          {form.error && (
            <p role="alert" className="text-destructive">
              {form.error}
            </p>
          )}
        </PortalRootProvider>
      </PopoverContent>
    </Popover>
  );
}
