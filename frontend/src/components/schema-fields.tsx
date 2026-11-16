import { useId, type ReactNode } from "react";
import { Button } from "./ui/button";
import { Field, FieldGroup, FieldLabel } from "./ui/field";
import { SemanticControl } from "./semantic-control";
import type { FieldSchema, ObjectSchema } from "../lib/pages/schema";
import type { FormController } from "../lib/pages/use-form";
export type FieldOptions = Record<string, ReadonlyArray<{ value: string; label: string }>>;
const initial = (field: FieldSchema): unknown => field.default !== undefined ? structuredClone(field.default)
  : field.properties ? Object.fromEntries(Object.entries(field.properties).map(([key, value]) => [key, initial(value)]))
  : field.items ? [] : field.type === "integer" || field.type === "number" ? 0 : "";
function NodeInput({ field, value, change, options = {}, disabled, required = false, accessory }: {
  field: FieldSchema; value: unknown; change: (value: unknown) => void; options?: FieldOptions; disabled: boolean; required?: boolean; accessory?: ReactNode;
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
  const control = <SemanticControl id={id} field={field} value={value} change={change} choices={choices} disabled={disabled} required={required}/>;
  if (ui?.widget === "checkbox" || field.type === "boolean") return <Field orientation="horizontal" className="w-fit gap-2">
    {control}<FieldLabel htmlFor={id}>{ui?.label ?? field.description}</FieldLabel>
  </Field>;
  if (ui?.hideLabel) return <Field>{control}</Field>;
  return <Field>{accessory ? <div className="flex flex-wrap items-center gap-3">
    <FieldLabel htmlFor={id}>{ui?.label ?? field.description}</FieldLabel>{accessory}
  </div> : <FieldLabel htmlFor={id}>{ui?.label ?? field.description}</FieldLabel>}{control}</Field>;
}
export function SchemaFields({ schema, values, change, options = {}, disabled = false }: {
  schema: ObjectSchema; values: Record<string, unknown>; change: (patch: Record<string, unknown>) => void; options?: FieldOptions; disabled?: boolean;
}) {
  const entries = Object.entries(schema.properties);
  const input = (name:string, field:FieldSchema, accessory?:ReactNode) => <NodeInput key={name} field={field} value={values[name]} change={value => change({ [name]: value })} options={options} disabled={disabled || Boolean(field.ui?.readOnlyWhen?.some(key => values[key]))} required={schema.required.includes(name)} accessory={accessory}/>;
  return <FieldGroup>{entries.filter(([,field])=>!field.ui?.attachTo || !schema.properties[field.ui.attachTo]).map(([name,field])=>{
    const attached = entries.filter(([,child])=>child.ui?.attachTo===name);
    return input(name,field,attached.length ? <div className="flex flex-wrap items-center gap-2">{attached.map(([key,child])=>input(key,child))}</div> : undefined);
  })}</FieldGroup>;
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
