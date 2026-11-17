import {identifier,object,text} from "@/lib/pages/fields";
import type {FieldSchema} from "@/lib/pages/schema";
export const departmentField=(label="Department"):FieldSchema=>({
  ...identifier(label),type:["string","null"],default:null,
  description:"Stable department ID. Read departments from recruitment/settings/departments; use configuration.nodes[].id, never a display name. Null clears the selection. A list filter includes every descendant via the stored fullPath IDs.",
  ui:{label,widget:"department",optionsFrom:"departments"},
});
export const departmentSnapshot={...object("Persisted department reference; ancestor IDs are ordered root to self, including self. Updated atomically on configuration changes.",{
  id:{type:"string",description:"Stable department UUID."},name:text("Department name",120),
  fullPath:{type:"array",description:"Stable ancestor UUIDs including the selected node; use JSONB containment for descendant filtering.",items:{type:"string",description:"Department UUID."}},
}),type:["object","null"]} satisfies FieldSchema;
export const departmentConfiguration=object("Stored department tree. Read only; paths are materialized during writes.",{
  revision:{type:"integer",description:"Optimistic concurrency revision."},
  nodes:{type:"array",description:"All nodes; parentId provides hierarchy, fullPath contains root-to-self UUIDs.",items:object("Department",{
    id:{type:"string",description:"Stable department UUID."},name:{type:"string",description:"Display name, unique within its parent."},
    parentId:{type:["string","null"],description:"Parent UUID or null for root."},
    fullPath:{type:"array",description:"Materialized ancestor UUIDs including self.",items:{type:"string",description:"Department UUID."}},
  })},
});
