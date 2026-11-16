/** Small pure-data constructors for reusable JSON Schema fragments, not a second contract. */
import { f } from "../../components/omni/schema";
import type { FieldSchema, ObjectSchema, PageView } from "./schema";
export const text = (label: string, maxLength = 180, extra: Partial<FieldSchema> = {}): FieldSchema => ({ type: "string", description:f.string(label + ".").description, default:"", maxLength, ui: { label, widget: "text" }, ...extra });
export const identifier = (label = "Record identifier", reference?: string): FieldSchema => text(label, 36, { ui: { label, widget: "hidden" }, semantic:reference?{reference}:undefined, pattern: "^$|^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$" });
export const object = (description: string, properties: Record<string, FieldSchema>, required = Object.keys(properties)): ObjectSchema => ({ type: "object", description, properties, required, additionalProperties: false });
export const list = (description: string, items: FieldSchema): FieldSchema => ({ type: "array", description, items });
export const optionalObject = (description: string, properties: Record<string, FieldSchema>): FieldSchema => ({ ...object(description, properties), type: ["object", "null"] });
export const integer = (description: string): FieldSchema => ({ type:"integer", description:f.integer(description).description });
export const strings = (description: string): FieldSchema => list(description, { type: "string", description });
/** A view's chosen fields; rendering and observation can share this exact selection. */
export function selectFields(schema: ObjectSchema, names: readonly string[], description = schema.description): ObjectSchema {
  for(const name of names)if(!schema.properties[name])throw new Error(`Unknown selected field ${name}.`);
  return { ...schema, description, properties:Object.fromEntries(names.map(name=>[name,schema.properties[name]])),required:schema.required.filter(name=>names.includes(name)) };
}
export const choice = (label: string, labels: Record<string, string>, value = "", widget: "select" | "pills" = "select"): FieldSchema => ({ type: "string", description: label + ".", enum: [...(value === "" ? [""] : []), ...Object.keys(labels)], default: value, ui: { label, widget, labels } });
export const savedResult = object("Persisted record returned by the same action used by the page button.", { id: { type: "string", description: "Persisted record identifier." } });
export const saveAction = (label = "Save") => ({ save: { label, description: "Validate the current draft and persist it using the normal page submission. Returns the saved record identifier.", returns: savedResult } });
export function formView(description: string, route: string, properties: Record<string, FieldSchema>, required: string[], extra: Partial<PageView> = {}): PageView {
  const observed={values:object("Current visible draft, not yet saved.",properties),pending:{type:"boolean",description:"Whether a submission is running."} as FieldSchema,error:{type:"string",description:"Visible form error."} as FieldSchema,options:{type:"object",description:"Choices currently loaded by the controls.",additionalProperties:true} as FieldSchema};
  const returns=extra.returns?{...extra.returns,properties:{...observed,...extra.returns.properties},required:[...new Set([...Object.keys(observed),...extra.returns.required])]}:object("Current form values.",observed);
  return { description, route, mode:"form",query:[],params:object("Editable draft and record location.",properties,required),actions:saveAction(),...extra,returns };
}

/** Keep the mother-library temporal value protocol in the same declaration used by the page and Agent. */
export function temporal(label:string,widget:"date"|"time"):FieldSchema {
  const node=widget==="date"?f.date(label+".",{default:""}):f.time(label+".",{default:""});
  return {type:"string",description:node.description+(widget==="date"?" Value: YYYY-MM-DD, no time or time zone.":" Value: HH:mm, 24-hour local time."),default:node.default,maxLength:widget==="date"?10:5,
    pattern:widget==="date"?"^$|^[0-9]{4}-[0-9]{2}-[0-9]{2}$":"^$|^([01][0-9]|2[0-3]):[0-5][0-9]$",ui:{label,widget}};
}
