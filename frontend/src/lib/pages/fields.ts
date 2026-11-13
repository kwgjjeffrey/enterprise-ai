/** Small pure-data constructors for reusable JSON Schema fragments, not a second contract. */
import type { FieldSchema, ObjectSchema, PageView } from "./schema";
export const text = (label: string, maxLength = 180, extra: Partial<FieldSchema> = {}): FieldSchema => ({ type: "string", description: label + ".", default: "", maxLength, ui: { label, widget: "text" }, ...extra });
export const identifier = (label = "Record identifier"): FieldSchema => text(label, 36, { ui: { label, widget: "hidden" }, pattern: "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" });
export const object = (description: string, properties: Record<string, FieldSchema>, required = Object.keys(properties)): ObjectSchema => ({ type: "object", description, properties, required, additionalProperties: false });
export const list = (description: string, items: FieldSchema): FieldSchema => ({ type: "array", description, items });
export const optionalObject = (description: string, properties: Record<string, FieldSchema>): FieldSchema => ({ ...object(description, properties), type: ["object", "null"] });
export const integer = (description: string): FieldSchema => ({ type: "integer", description });
export const strings = (description: string): FieldSchema => list(description, { type: "string", description });
export const choice = (label: string, labels: Record<string, string>, value = "", widget: "select" | "pills" = "select"): FieldSchema => ({ type: "string", description: label + ".", enum: [...(value === "" ? [""] : []), ...Object.keys(labels)], default: value, ui: { label, widget, labels } });
export const savedResult = object("Persisted record returned by the same action used by the page button.", { id: { type: "string", description: "Persisted record identifier." } });
export const saveAction = (label = "Save") => ({ save: { label, description: "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.", returns: savedResult } });
export function formView(description: string, route: string, properties: Record<string, FieldSchema>, required: string[], extra: Partial<PageView> = {}): PageView {
  return { description, route, mode: "form", query: [], params: object("Editable draft and record location.", properties, required),
    returns: object("Current form values. These are drafts until the explicit save action succeeds.", { values: object("Current draft.", properties), pending: { type: "boolean", description: "Whether a submission is running." }, error: { type: "string", description: "Visible validation or submission error." }, options: { type: "object", description: "Actual available choices keyed by the field's option source. Each choice has value and label.", additionalProperties: true } }),
    actions: saveAction(), ...extra };
}
