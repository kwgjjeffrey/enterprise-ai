/** Host adapter, not a second field renderer: every scalar dispatches through Omni's real AutoInput. */
import { useId, useLayoutEffect } from "react";
import { AutoInput, seedLabels } from "./omni/auto";
import { CheckboxGroup, TagsInput } from "./omni/field-controls";
import { Tabs } from "./omni/navigation";
import { omniNode, normalizeOmniValue, personPresentation, type SemanticOptions } from "@/lib/pages/omni-fields";
import type { FieldSchema } from "@/lib/pages/schema";
export function SemanticControl({id,field,value,change,choices,disabled=false,required=false,autoFocus=false}:{id?:string;field:FieldSchema;value:unknown;change:(value:unknown)=>void;choices?:SemanticOptions;disabled?:boolean;required?:boolean;autoFocus?:boolean}) {
  const generated=useId(),controlId=id??generated;
  const options=choices??(field.enum??[]).filter((v):v is string=>typeof v==="string"&&v!=="").map(value=>({value,label:field.ui?.labels?.[value]??value}));
  const label=field.ui?.label??field.description;
  const node=omniNode(field,options);
  if((field.ui?.widget==="department"||field.ui?.widget==="tree"))seedLabels(Object.fromEntries(options.map(o=>[o.value,o.label])));
  const types=Array.isArray(field.type)?field.type:[field.type];
  const unavailable=(field.ui?.widget==="select"||Boolean(field.enum))&&options.length===0&&!value;
  const blocked=disabled||unavailable;
  useLayoutEffect(()=>{if(autoFocus&&!blocked)document.getElementById(controlId)?.focus();},[autoFocus,blocked,controlId]);
  const receive=(next:unknown)=>change(normalizeOmniValue(field,next));
  return <fieldset disabled={blocked} className="m-0 min-w-0 border-0 p-0" data-semantic-component={node.widget??node.type} data-component-source="omni-builder" aria-disabled={blocked||undefined}>
    <span id={`${controlId}-label`} className="sr-only">{label}</span>
    {field.ui?.widget==="tabs"?<Tabs label={label} value={String(value)} onChange={next=>change(next)} items={options.map(option=>({...option,disabled,content:null}))}/>:
      field.ui?.widget==="multi-choice"?<div className="flex flex-col gap-2"><CheckboxGroup id={controlId} label={label} options={[...options]} value={(value??[])as string[]} onChange={change}/><TagsInput label={`Custom ${label.toLowerCase()}`} value={(value??[])as string[]} onChange={change} maxLength={field.items?.maxLength} inline={field.ui?.inlineTags}/></div>:
      <AutoInput key={(field.ui?.widget==="department"||field.ui?.widget==="tree")?JSON.stringify(options):undefined} id={controlId} node={{...node,required}} value={field.ui?.widget==="person" ? personPresentation(field,value,options) : value} onChange={receive} ctx={{__allowPresent:types.includes("null")&&field.ui?.allowPresent!==false}}
        inputProps={{autoFocus,placeholder:field.ui?.placeholder,type:field.ui?.inputType==="date"||field.ui?.inputType==="time"?undefined:field.ui?.inputType,disabled:blocked,required,min:field.minimum,max:field.maximum,maxLength:field.items?.maxLength??field.maxLength,step:types.includes("integer")?1:undefined}}/>}
  </fieldset>;
}
