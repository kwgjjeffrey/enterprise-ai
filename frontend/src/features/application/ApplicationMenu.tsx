import {useRef,useState,type RefObject} from "react";
import {useLocation} from "react-router-dom";
import {ChevronDown,Plus,Check} from "lucide-react";
import {Button} from "@/components/ui/button";
import {Dialog,DialogContent,DialogHeader,DialogTitle} from "@/components/ui/dialog";
import {DropdownMenu,DropdownMenuTrigger,DropdownMenuContent,DropdownMenuItem,DropdownMenuSeparator,DropdownMenuSub,DropdownMenuSubTrigger,DropdownMenuSubContent,DropdownMenuRadioGroup,DropdownMenuRadioItem} from "@/components/ui/dropdown-menu";
import {SchemaFields} from "@/components/schema-fields";
import {FormError} from "@/components/workflow";
import {object} from "@/lib/pages/fields";
import {usePageForm} from "@/lib/pages/use-form";
import {clearReadCache,request,useApi,ApiError} from "@/lib/api";
import {describePage} from "../chat/page-bridge";
import {candidatePage} from "../talent/schema";
import type {TalentDetail} from "../talent/api";
import {channelSourceChoices,type ChannelSources} from "@/components/omni/channel-source";
import {archiveReasonsField} from "./record.schema";
import {stages,stageLabel,type Application,type ApplicationSummary,type ActivityCounts} from "./api";

type Props={items:ApplicationSummary[];selected?:ApplicationSummary;person?:TalentDetail;activityCounts?:ActivityCounts;activityCountError?:string;loading:boolean;error?:string;retry:()=>void;onSaved:(value:Application)=>void;onSelect:(id:string,panel?:string)=>void;onAdd:()=>void;trigger:RefObject<HTMLButtonElement|null>};
/** One menu draft and one API path are shared by human commands and page actions. */
export function ApplicationMenu({items,selected,person,activityCounts,activityCountError="",loading,error,retry,onSaved,onSelect,onAdd,trigger}:Props){
 const [open,setOpen]=useState(false),pointer=useRef('mouse');
 const sources=useApi<ChannelSources>("/api/config/channel-sources"),location=useLocation();
 const active=describePage(location.pathname,location.search),archiving=new URLSearchParams(location.search).get("panel")==="archive_application";
 const find=(id:unknown)=>items.find(a=>a.id===id);
 const target=(values:Record<string,unknown>)=>{const item=find(values.editApplicationId);if(!item)throw Error("Select an Application from this candidate's job menu.");return item;};
 async function patch(item:ApplicationSummary,suffix:string,body:object){
  try{const saved=await request<Application>(`/api/applications/${item.id}/${suffix}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify(body),invalidate:false});clearReadCache();onSaved(saved);return {id:saved.id};}
  catch(e){if(e instanceof ApiError&&e.status===409)retry();throw e;}
 }
 const form=usePageForm({page:candidatePage,view:"resume",initial:{editApplicationId:selected?.id??"",stage:selected?.stage??"screening",channelSourceId:selected?.channelSource?.id??null,archiveReasons:[]},
  ready:Boolean(person)&&!loading,error,
  enabled:active.view==="resume"&&!active.editor,
  options:()=>({applications:items.map(a=>({value:a.id,label:a.jobTitle})),channelSources:channelSourceChoices(sources.data)}),
  preparePatch:(values,current)=>{if(!Object.hasOwn(values,"editApplicationId")||values.editApplicationId===current.editApplicationId)return values;const a=find(values.editApplicationId);if(!a&&values.editApplicationId)throw Error("Application not found in this candidate's job menu.");return {stage:a?.stage??"screening",channelSourceId:a?.channelSource?.id??null,...values};},
  loaded:()=>person?{record:person,application:selected??null,editingApplication:find(form.values.editApplicationId)??null,applications:items,activityCounts:activityCounts??null,activityCountError}:undefined,
  actions:{
   change_stage:values=>{const item=target(values);return patch(item,"stage",{stage:values.stage,expectedStage:item.stage});},
   change_channel_source:values=>{const item=target(values);return patch(item,"channel-source",{channelSourceId:values.channelSourceId,expectedUpdatedAt:item.updatedAt});},
   archive:async values=>{const item=target(values);const result=await patch(item,"status",{status:"archived",expectedStatus:item.status,expectedUpdatedAt:item.updatedAt,archiveReasons:values.archiveReasons});onSelect(item.id);return result;},
   restore:values=>{const item=target(values);return patch(item,"status",{status:"active",expectedStatus:item.status,expectedUpdatedAt:item.updatedAt,archiveReasons:[]});},
  },
 });
 const stageValue=(item:ApplicationSummary)=>form.values.editApplicationId===item.id?String(form.values.stage) as ApplicationSummary["stage"]:item.stage;
 const channelValue=(item:ApplicationSummary)=>form.values.editApplicationId===item.id?String(form.values.channelSourceId??""):item.channelSource?.id??"";
 const channelName=(item:ApplicationSummary)=>sources.data?.nodes.find(n=>n.id===channelValue(item))?.name??item.channelSource?.name??"Unassigned";
 const invoke=(action:string,item:ApplicationSummary,values:Record<string,unknown>={})=>{setOpen(false);void form.run(action,{editApplicationId:item.id,...values}).catch(()=>{}).finally(()=>requestAnimationFrame(()=>trigger.current?.focus()));};
 const choose=(id:string,panel?:string)=>{setOpen(false);onSelect(id,panel);};
 return <><DropdownMenu open={open} onOpenChange={setOpen}>
  <DropdownMenuTrigger render={<Button ref={trigger} variant="outline" className="profile-application-select" aria-label="Application" disabled={loading||form.pending}/> }><span className="profile-application-job">{selected?.jobTitle??(loading?"Loading applications…":"Talent profile")}</span><ChevronDown aria-hidden="true" size={16}/></DropdownMenuTrigger>
  <DropdownMenuContent align="end" className="profile-application-menu">
   <DropdownMenuItem onClick={()=>choose("talent-profile")}>Talent profile</DropdownMenuItem>
   {items.map(item=><DropdownMenuSub key={item.id} onOpenChange={opened=>{if(opened&&!form.pending&&form.values.editApplicationId!==item.id)form.change({editApplicationId:item.id});}}>
    <DropdownMenuSubTrigger closeDelay={180} className="profile-application-option" label={item.jobTitle} aria-label={item.jobTitle} aria-description={[item.department||"Unassigned department",item.channelSource?.label||"Unassigned channel",stageLabel(item.stage)].join(" · ")} aria-current={selected?.id===item.id?"page":undefined}
     onPointerDown={e=>{pointer.current=e.pointerType;}}
     onClick={e=>{if(e.detail>0&&pointer.current!=="touch")choose(item.id);}}
     onKeyDown={e=>{if(e.key==="Enter"){e.preventDefault();choose(item.id);}}}>
      <span className="profile-application-choice"><span className="profile-application-job">{item.jobTitle}</span><span className="profile-application-meta" title={[item.department||"Unassigned department",item.channelSource?.label||"Unassigned channel",stageLabel(item.stage)].join(" · ")}><span>{item.department||"Unassigned department"}</span><span>{item.channelSource?.label||"Unassigned channel"}</span><span>{stageLabel(item.stage)}{item.status==="archived"?" · Archived":""}</span></span></span>
    </DropdownMenuSubTrigger>
    <DropdownMenuSubContent className="application-action-menu" aria-label={`${item.jobTitle} actions`}>
     <DropdownMenuItem onClick={()=>choose(item.id)}>Open application</DropdownMenuItem>
     <DropdownMenuSeparator/>
     <DropdownMenuSub>
      <DropdownMenuSubTrigger closeDelay={180} disabled={form.pending||item.status==="archived"}>Stage<span className="menu-current-value">{stageLabel(stageValue(item))}</span></DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="application-action-menu" aria-label="Change application stage"><DropdownMenuRadioGroup value={stageValue(item)}>{stages.map(s=><DropdownMenuRadioItem key={s.value} value={s.value} disabled={form.pending} onClick={()=>invoke("change_stage",item,{stage:s.value})}>{s.label}</DropdownMenuRadioItem>)}</DropdownMenuRadioGroup></DropdownMenuSubContent>
     </DropdownMenuSub>
     <DropdownMenuSub>
      <DropdownMenuSubTrigger closeDelay={180} disabled={form.pending}>Channel source<span className="menu-current-value">{channelName(item)}</span></DropdownMenuSubTrigger>
      <DropdownMenuSubContent className="application-channel-menu" aria-label="Change application channel source">
       {sources.loading?<DropdownMenuItem disabled>Loading channel sources…</DropdownMenuItem>:sources.error?<DropdownMenuItem closeOnClick={false} onClick={sources.retry}>Retry loading channel sources</DropdownMenuItem>:!sources.data?.nodes.length?<DropdownMenuItem disabled>No channel sources configured</DropdownMenuItem>:<DropdownMenuRadioGroup value={channelValue(item)}><ChannelCommands nodes={sources.data.nodes} parentId={null} selected={channelValue(item)} choose={id=>invoke("change_channel_source",item,{channelSourceId:id})}/></DropdownMenuRadioGroup>}
      </DropdownMenuSubContent>
     </DropdownMenuSub>
     <DropdownMenuSeparator/>
     {item.status==="active"?<DropdownMenuItem onClick={()=>choose(item.id,"archive_application")}>Archive application</DropdownMenuItem>:<DropdownMenuItem onClick={()=>invoke("restore",item)}>Restore application</DropdownMenuItem>}
    </DropdownMenuSubContent>
   </DropdownMenuSub>)}
   <DropdownMenuSeparator/><DropdownMenuItem onClick={()=>{setOpen(false);onAdd();}}><Plus aria-hidden="true" size={16}/>Add to job</DropdownMenuItem>
   {!items.length&&!loading&&<DropdownMenuItem disabled>No applications yet</DropdownMenuItem>}
  </DropdownMenuContent>
 </DropdownMenu>
 <FormError message={form.error}/>{form.error&&<Button size="sm" variant="ghost" onClick={retry}>Reload applications</Button>}
 <Dialog open={archiving} onOpenChange={(value:boolean)=>{if(!value&&selected)onSelect(selected.id);}}><DialogContent className="" finalFocus={trigger}><DialogHeader className=""><DialogTitle className="">Archive application</DialogTitle></DialogHeader>
  <form className="workflow-form" onSubmit={e=>{e.preventDefault();void form.run("archive").catch(()=>{});}}><SchemaFields schema={object("Archive application",{archiveReasons:archiveReasonsField})} values={form.values} change={form.change} disabled={form.pending||!form.ready}/><FormError message={form.error}/><div className="workflow-actions"><Button type="submit" disabled={form.pending||!form.ready}>Archive application</Button><Button variant="ghost" type="button" onClick={()=>{if(selected)onSelect(selected.id);}}>Cancel</Button></div></form>
 </DialogContent></Dialog></>;
}

/** Tree composition only: Base UI owns hover, collision handling and keyboard focus. */
function ChannelCommands({nodes,parentId,selected,choose}:{nodes:ChannelSources["nodes"];parentId:string|null;selected?:string;choose:(id:string)=>void}){
 const pointer=useRef("mouse");
 return <>{nodes.filter(n=>n.parentId===parentId).map(n=>nodes.some(c=>c.parentId===n.id)?<DropdownMenuSub key={n.id}>
  <DropdownMenuSubTrigger closeDelay={180} label={n.name} aria-label={n.name} onPointerDown={e=>{pointer.current=e.pointerType;}} onClick={e=>{if(e.detail>0&&pointer.current!=="touch")choose(n.id);}}>{n.name}{selected===n.id&&<Check aria-hidden="true" size={14}/>}</DropdownMenuSubTrigger>
  <DropdownMenuSubContent className="application-channel-menu" aria-label={n.label}><DropdownMenuRadioItem value={n.id} onClick={()=>choose(n.id)}>Use {n.name}</DropdownMenuRadioItem><DropdownMenuSeparator/><ChannelCommands nodes={nodes} parentId={n.id} selected={selected} choose={choose}/></DropdownMenuSubContent>
 </DropdownMenuSub>:<DropdownMenuRadioItem key={n.id} value={n.id} label={n.name} title={n.label} onClick={()=>choose(n.id)}><span className="truncate">{n.name}</span></DropdownMenuRadioItem>)}</>;
}
