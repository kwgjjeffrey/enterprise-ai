import { f, type Node } from "../../components/omni/schema";
import type { FieldSchema } from "./schema";
export type SemanticOptions=ReadonlyArray<{value:string;label:string}>;
export function omniNode(field:FieldSchema,choices:SemanticOptions=[]):Node {
  const label=field.ui?.label??field.description;
  const widget=field.ui?.widget;
  const labels=Object.fromEntries(choices.map(option=>[option.value,option.label]));
  const types=Array.isArray(field.type)?field.type:[field.type];
  const base={title:label,default:field.default};
  if(widget==="tree")return f.tree(field.description,{...base,api:{fn:"ats-channel-sources",mode:"whole",params:{q:"${term}"}}});
  if(widget==="department")return f.tree(field.description,{...base,api:{fn:"ats-departments",mode:"whole",params:{q:"${term}"}}});
  if(widget==="person")return f.person(field.description,{...base,fn:"ats-registered-people",multiple:types.includes("array")});
  if(widget==="date"||field.ui?.inputType==="date")return f.date(field.description,base);
  if(widget==="time"||field.ui?.inputType==="time")return f.time(field.description,base);
  if(widget==="datetime")return f.datetime(field.description,base);
  if(widget==="month")return {...f.date(field.description,base),widget:"month",format:[field.ui?.allowPresent===false?"YYYY-MM; null means an unknown date.":"YYYY-MM; null means Present only for a nullable end month."]};
  if(widget==="textarea")return f.textarea(field.description,base);
  if(widget==="checkbox"||types.includes("boolean"))return f.checkbox(field.description,base);
  if(widget==="checkbox-group")return f.checkboxGroup(field.description,{...base,fixed:choices.map(option=>option.value),labels});
  if(widget==="tags"||field.items)return f.tags(field.description,base);
  if(widget==="tabs")return {...f.select(field.description,{...base,fixed:choices.map(option=>option.value),labels}),widget:"tabs"};
  if(widget==="pills"||widget==="radio")return f.radio(field.description,{...base,fixed:choices.map(option=>option.value),labels});
  if(field.enum||widget==="select")return f.select(field.description,{...base,fixed:choices.map(option=>option.value).filter(Boolean),labels});
  return types.includes("integer")?f.integer(field.description,base):types.includes("number")?f.number(field.description,base):f.string(field.description,base);
}

export function normalizeOmniValue(field:FieldSchema,next:unknown):unknown {
  const types=Array.isArray(field.type)?field.type:[field.type];
  if(field.ui?.widget==="person") {
    const identity=(value:unknown)=>typeof value === "string" ? value : value && typeof value === "object" ? String((value as {value?:unknown}).value ?? "") : "";
    return types.includes("array") ? (Array.isArray(next) ? next.map(identity).filter(Boolean) : []) : identity(next) || null;
  }
  if(types.includes("number")||types.includes("integer"))return next===""?(types.includes("null")?null:field.default??0):Number(next);
  return next===""&&types.includes("null")?null:next;
}

/** Presentation references are derived from canonical account IDs; they never become form state. */
export function personPresentation(field:FieldSchema,value:unknown,choices:SemanticOptions) {
  const ref=(id:string)=>{const label=choices.find(option=>option.value===id)?.label;return {value:id,...(label?{label:label.split(" · ")[0]}:{})};};
  return field.type==="array" ? (Array.isArray(value)?value.map(id=>ref(String(id))):[]) : value?ref(String(value)):null;
}
