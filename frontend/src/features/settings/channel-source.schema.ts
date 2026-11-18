import {identifier,object,text} from "@/lib/pages/fields";
import type {FieldSchema} from "@/lib/pages/schema";
export const channelSourceField=(label="Channel source"):FieldSchema=>({
  ...identifier(label),type:["string","null"],default:null,
  description:"Stable channel source ID. Read channel sources from recruitment/settings/channel-sources; use configuration.nodes[].id, never a display name. Null clears the selection. A list filter includes every descendant via the stored fullPath IDs.",
  ui:{label,widget:"tree",optionsFrom:"channelSources"},
});
export const channelSourceSnapshot={...object("Persisted channelSource reference; ancestor IDs are ordered root to self, including self. Updated atomically on configuration changes.",{
  id:{type:"string",description:"Stable channel source UUID."},name:text("Channel source name",120),label:text("Full channel source path"),
  fullPath:{type:"array",description:"Stable ancestor UUIDs including the selected node; use JSONB containment for descendant filtering.",items:{type:"string",description:"Channel source UUID."}},
}),type:["object","null"]} satisfies FieldSchema;
export const channelSourceConfiguration=object("Stored channelSource tree. Read only; paths are materialized during writes.",{
  revision:{type:"integer",description:"Optimistic concurrency revision."},
  nodes:{type:"array",description:"All nodes; parentId provides hierarchy, fullPath contains root-to-self UUIDs.",items:object("Channel source",{
    id:{type:"string",description:"Stable channel source UUID."},name:{type:"string",description:"Display name, unique within its parent."},
    parentId:{type:["string","null"],description:"Parent UUID or null for root."},
    fullPath:{type:"array",description:"Materialized ancestor UUIDs including self.",items:{type:"string",description:"Channel source UUID."}},
    label:text("Full channel source path"),systemKey:{type:["string","null"],description:"Protected default identity talent_pool or other_job; null for custom nodes."},
  })},
});
