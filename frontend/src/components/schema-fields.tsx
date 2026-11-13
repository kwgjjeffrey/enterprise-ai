import { useId, useState, type ChangeEvent } from "react";
import { Button } from "./ui/button";
import { MonthPicker } from "./month-picker";
import { Input } from "./ui/input";
import { Textarea } from "./ui/textarea";
import { Field, FieldGroup, FieldLabel } from "./ui/field";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { RadioGroup, RadioGroupItem } from "./ui/radio-group";
import { Tabs, TabsList, TabsTrigger } from "./ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "./ui/toggle-group";
import type { FieldSchema, ObjectSchema } from "../lib/pages/schema";
import type { FormController } from "../lib/pages/use-form";
export type FieldOptions = Record<string, ReadonlyArray<{ value: string; label: string }>>;
const initial = (field: FieldSchema): unknown => field.default !== undefined ? structuredClone(field.default)
  : field.properties ? Object.fromEntries(Object.entries(field.properties).map(([key, value]) => [key, initial(value)]))
  : field.items ? [] : field.type === "integer" || field.type === "number" ? 0 : "";
function MultiChoice({ field, value, onChange, options, disabled }: {
  field: FieldSchema; value: string[]; onChange: (value: unknown) => void; options: ReadonlyArray<{ value: string; label: string }>; disabled: boolean;
}) {
  const [draft, setDraft] = useState("");
  const choices = [...options, ...value.filter(item => !options.some(option => option.value === item)).map(item => ({ value: item, label: item }))];
  return <div className="flex flex-col gap-2">
    <ToggleGroup multiple value={value} onValueChange={onChange} variant="outline" size="sm" className="flex-wrap" aria-label={field.ui?.label} disabled={disabled}>
      {choices.map(option => <ToggleGroupItem key={option.value} value={option.value}>{option.label}</ToggleGroupItem>)}
    </ToggleGroup>
    <Input value={draft} disabled={disabled} maxLength={120} placeholder="Add a reason and press Enter" onChange={event => setDraft(event.target.value)} onKeyDown={event => {
      if (event.key === "Enter") { event.preventDefault(); const next = draft.trim(); if (next) onChange([...new Set([...value, next])]); setDraft(""); }
    }} />
  </div>;
}
function NodeInput({ field, value, change, options = {}, disabled, required = false }: {
  field: FieldSchema; value: unknown; change: (value: unknown) => void; options?: FieldOptions; disabled: boolean; required?: boolean;
}) {
  const id = useId();
  const ui = field.ui;
  if (ui?.widget === "hidden") return null;
  if (field.properties) return <section className="workflow-form"><h2>{ui?.label ?? field.description}</h2>
    <SchemaFields schema={{ ...field, type: "object", required: field.required ?? [], additionalProperties: false, properties: field.properties }}
      values={(value ?? {}) as Record<string, unknown>} change={patch => change({ ...(value as object), ...patch })} options={options} disabled={disabled} />
  </section>;
  if (field.items?.properties) {
    const rows = (value ?? []) as Record<string, unknown>[];
    return <section className="workflow-form"><h3>{ui?.label ?? field.description}</h3>
      {rows.map((row, index) => <div key={index} className="workflow-form workflow-inset">
        <SchemaFields schema={field.items as ObjectSchema} values={row} change={patch => change(rows.map((item, position) => position === index ? { ...item, ...patch } : item))} disabled={disabled} options={options} />
        <Button type="button" variant="ghost" disabled={disabled} onClick={() => change(rows.filter((_, position) => position !== index))}>{ui?.removeLabel ?? "Remove"}</Button>
      </div>)}
      <Button type="button" variant="outline" disabled={disabled} onClick={() => change([...rows, initial(field.items!)])}>{ui?.addLabel ?? "Add entry"}</Button>
    </section>;
  }
  const choices = ui?.optionsFrom ? options[ui.optionsFrom] ?? []
    : ui?.options ? ui.options.map(option => ({ value: String(option.value), label: option.label }))
    : (field.enum ?? []).filter((item): item is string => typeof item === "string" && item !== "").map(value => ({ value, label: ui?.labels?.[value] ?? value }));
  const types = Array.isArray(field.type) ? field.type : [field.type];
  const number = types.includes("number") || types.includes("integer");
  let control;
  if (ui?.widget === "month") control = <MonthPicker id={id} label={ui.label ?? field.description ?? "Month"} value={value === null ? null : String(value ?? "")} onChange={change} allowPresent={types.includes("null")} disabled={disabled} />;
  else if (ui?.widget === "tabs") control = <Tabs value={String(value)} onValueChange={change}><TabsList aria-label={ui.label}>{choices.map(option => <TabsTrigger key={option.value} value={option.value} disabled={disabled}>{option.label}</TabsTrigger>)}</TabsList></Tabs>;
  else if (ui?.widget === "radio") control = <RadioGroup value={String(value??"")} onValueChange={change} disabled={disabled} aria-label={ui.label} className="flex flex-wrap gap-4">
    {choices.map(option=><label key={option.value} className="flex items-center gap-2"><RadioGroupItem value={option.value}/>{option.label}</label>)}
  </RadioGroup>;
  else if (ui?.widget === "pills") control = <ToggleGroup value={value ? [String(value)] : []} variant="outline" disabled={disabled} aria-label={ui.label} onValueChange={values => change(values[0] ?? "")}>
    {choices.map(option => <ToggleGroupItem key={option.value} value={option.value}>{option.label}</ToggleGroupItem>)}
  </ToggleGroup>;
  else if (ui?.widget === "multi-choice") control = <MultiChoice field={field} value={(value ?? []) as string[]} onChange={change} options={choices} disabled={disabled} />;
  else if (field.enum || ui?.widget === "select") control = <Select value={String(value ?? "") || null} disabled={disabled} onValueChange={value => { if (value !== null) change(number ? Number(value) : value); }}>
    <SelectTrigger id={id} className="w-full"><SelectValue placeholder={ui?.label}>{choices.find(option => option.value === value)?.label ?? (value ? String(value) : ui?.label)}</SelectValue></SelectTrigger>
    <SelectContent><SelectGroup>{choices.map(option => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectGroup></SelectContent>
  </Select>;
  else if (field.items) control = <Textarea className="" id={id} disabled={disabled} value={((value ?? []) as string[]).join(ui?.separator ?? "\n")} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => change(event.target.value.split(ui?.separator ?? "\n").map(item => item.trim()))} />;
  else if (ui?.widget === "textarea") control = <Textarea className="" id={id} disabled={disabled} maxLength={field.maxLength} value={String(value ?? "")} onChange={(event: ChangeEvent<HTMLTextAreaElement>) => change(event.target.value)} />;
  else if (ui?.widget === "datetime") {
    const timestamp = Number(value);
    const local = timestamp ? new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60000).toISOString().slice(0,16) : "";
    control = <Input id={id} type="datetime-local" required={required} disabled={disabled} value={local} onChange={event => change(event.target.value ? new Date(event.target.value).getTime() : null)} />;
  } else control = <Input id={id} type={number ? "number" : ui?.inputType ?? "text"} min={field.minimum} max={field.maximum} step={types.includes("integer") ? 1 : undefined}
    disabled={disabled} required={required} maxLength={field.maxLength} value={value === null ? "" : String(value ?? "")} onChange={event => change(number ? event.target.value === "" ? types.includes("null") ? null : field.default ?? 0 : Number(event.target.value) : event.target.value === "" && types.includes("null") ? null : event.target.value)} />;
  return <Field><FieldLabel htmlFor={id}>{ui?.label ?? field.description}</FieldLabel>{control}</Field>;
}
export function SchemaFields({ schema, values, change, options = {}, disabled = false }: {
  schema: ObjectSchema; values: Record<string, unknown>; change: (patch: Record<string, unknown>) => void; options?: FieldOptions; disabled?: boolean;
}) {
  return <FieldGroup>{Object.entries(schema.properties).map(([name, field]) => <NodeInput key={name} field={field} value={values[name]} change={value => change({ [name]: value })} options={options} disabled={disabled || Boolean(field.ui?.readOnlyWhen?.some(key => values[key]))} required={schema.required.includes(name)} />)}</FieldGroup>;
}
export function SchemaForm({ controller, label = "Save", options, onCancel }: { controller: FormController; label?: string; options?: FieldOptions; onCancel?: () => void }) {
  return <form className="workflow-form workflow-inset" onSubmit={event => { event.preventDefault(); controller.invoke(); }}>
    <SchemaFields schema={controller.view.params} values={controller.values} change={controller.change} options={options ?? controller.getOptions()} disabled={controller.pending || !controller.ready} />
    {controller.error && <p role="alert" className="workflow-error">{controller.error}</p>}
    <div className="workflow-actions"><Button type="submit" disabled={controller.pending || !controller.ready}>{controller.pending ? "Saving…" : label}</Button>
      {onCancel && <Button type="button" variant="ghost" disabled={controller.pending} onClick={onCancel}>Cancel</Button>}
    </div>
  </form>;
}
