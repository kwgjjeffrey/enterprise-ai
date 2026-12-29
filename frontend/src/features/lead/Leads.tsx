import { useLocation, useNavigate, useParams } from "react-router-dom";
import { LeadGrid } from "./LeadGrid";
import { leadResumePreview } from "./display";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { SchemaForm } from "@/components/schema-fields";
import { PageFilters } from "@/components/page-filters";
import { formatDate, Status, WorkflowHeader, WorkflowLink } from "@/components/workflow";
import { request, send, useApi } from "@/lib/api";
import { usePageParams, usePageObservation } from "@/lib/pages/use-page";
import { usePageForm } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import { describePage } from "../chat/page-bridge";
import { ViewFailure } from "@/lib/pages/view-failure";
import { PageError } from "../talent/shared";
import { type Lead, type LeadSummary } from "./api";
import { leadListPage,leadDetailPage,leadCreatePage,leadEditPage } from "./schema";
import { LeadNotes } from "./Notes";
export function LeadList(){
  const controls=usePageParams(leadListPage,"main");
  const leads=useApi<LeadSummary[]>("/api/leads?"+controls.query);
  usePageObservation(leadListPage,"main",controls,leads.data?{items:leads.data.map(row=>({...row,resumePreview:leadResumePreview(row.resume),status:row.convertedTalentId?"converted":"open"})),total:leads.data.length,visibleCount:leads.data.length}:undefined,leads.error);
  return <div className="talent-content workflow-page"><Card className="directory-card workflow-directory">
    <PageFilters controls={controls}/>
    {leads.loading?<p className="workflow-message" role="status">Loading leads…</p>:leads.error?<PageError message={leads.error} retry={leads.retry}/>:
      leads.data?.length?<LeadGrid rows={leads.data} refresh={saved=>leads.setData(leads.data!.map(row=>row.id===saved.id?saved:row))}/>:<p className="workflow-message">No leads found.</p>}
  </Card></div>;
}
export function LeadDetail(){
  const {id}=useParams(), location=useLocation();
  const lead=useApi<Lead>("/api/leads/"+id);
  const controls=usePageParams(leadDetailPage,"main");
  usePageObservation(leadDetailPage,"main",controls,lead.data?{record:lead.data}:undefined,lead.error,{enabled:describePage(location.pathname,location.search).view==="main"&&!describePage(location.pathname,location.search).editor});
  return <div className="talent-content workflow-page">{lead.loading?<p role="status">Loading lead…</p>:lead.error?<PageError message={lead.error} retry={lead.retry}/>:
    lead.data&&<LeadProfile key={lead.data.id} lead={lead.data} refresh={lead.retry}/>}</div>;
}
function LeadProfile({lead,refresh}:{lead:Lead;refresh:()=>void}){
  const people=useApi<{id:string;displayName:string}[]>("/api/evaluators");
  const go=useViewNavigation(),location=useLocation();
  const converting=new URLSearchParams(location.search).get("panel")==="convert";
  return <>
    {converting&&lead.convertedTalentId&&<ViewFailure page={leadDetailPage} view="convert" error="This Lead has already been converted."/>}
    <WorkflowHeader title={lead.name} description={[lead.headline,lead.company,lead.location].filter(Boolean).join(" · ")}
      actions={<><Status value={lead.convertedTalentId?"converted":"open"}>{lead.convertedTalentId?"Converted":"Open"}</Status><WorkflowLink to={"/recruitment/leads/"+lead.id+"/edit"}>Edit lead</WorkflowLink></>}/>
    <Card><CardHeader><CardTitle><h2>Lead details</h2></CardTitle></CardHeader><CardContent className="workflow-form">
      <dl className="workflow-fields lead-facts">
        <div><dt>Owner</dt><dd>{people.data?.find(p=>p.id===lead.ownerId)?.displayName??"—"}</dd></div>
        <div><dt>Source</dt><dd>{lead.source||"—"}</dd></div><div><dt>Email</dt><dd>{lead.email?<a href={"mailto:"+lead.email}>{lead.email}</a>:"—"}</dd></div>
        <div><dt>Phone</dt><dd>{lead.phoneE164?<a href={"tel:"+lead.phoneE164}>{lead.phoneE164}</a>:"No phone on file"}</dd></div>
      </dl>
      {lead.convertedTalentId?<div className="workflow-actions"><WorkflowLink to={"/recruitment/talent/"+lead.convertedTalentId}>View Talent profile</WorkflowLink>
        {lead.convertedAt!==null&&<span className="workflow-muted">Converted {formatDate(lead.convertedAt)}</span>}</div>
        :converting?<ConvertLead lead={lead} onCancel={()=>go(leadDetailPage,"main",{id:lead.id})}/>:<Button type="button" onClick={()=>go(leadDetailPage,"convert",{id:lead.id})}>Convert to Talent</Button>}
    </CardContent></Card><LeadNotes lead={lead} refresh={refresh}/>
  </>;
}
function ConvertLead({lead,onCancel}:{lead:Lead;onCancel:()=>void}){
  const navigate=useNavigate(),{hash}=useLocation();
  const form=usePageForm({page:leadDetailPage,view:"convert",initial:{phoneE164:lead.phoneE164??""},actions:{save:async values=>{
    if(lead.convertedTalentId)throw new Error("This Lead has already been converted.");
    const {id:_id,...payload}=values;
    const result=await send<{talentId:string}>("/api/leads/"+lead.id+"/convert","POST",payload);
    await request("/api/talent/"+result.talentId);
    navigate("/recruitment/talent/"+result.talentId+window.location.hash);return {id:result.talentId};
  }}});
  return <div className="workflow-form"><p className="workflow-muted">The phone identifies the Talent profile. Existing profiles are reused. Notes are copied and locked on the Lead.</p><SchemaForm controller={form} label="Convert lead" onCancel={onCancel}/></div>;
}
export function EditLead(){
  const {id}=useParams(),navigate=useNavigate(),{hash}=useLocation();
  const lead=useApi<Lead>(id?"/api/leads/"+id:null);
  const people=useApi<{id:string;displayName:string;email:string}[]>("/api/evaluators");
  const session=useApi<{user:{id:string}|null}>("/api/auth/session");
  const options=()=>({people:(people.data??[]).map(p=>({value:p.id,label:p.displayName+" · "+p.email}))});
  const form=usePageForm({page:id?leadEditPage:leadCreatePage,view:"main",initial:lead.data?{...lead.data}:{ownerId:session.data?.user?.id??null},ready:!lead.loading&&!people.loading&&!session.loading,error:lead.error||people.error||session.error,options,actions:{save:async values=>{
    const {id:_id,...payload}=values;
    const result=await send<Lead>(id?"/api/leads/"+id:"/api/leads",id?"PUT":"POST",payload);
    await request("/api/leads/"+result.id);
    navigate("/recruitment/leads/"+result.id+window.location.hash,{replace:true});return {id:result.id};
  }}});
  return <div className="talent-content workflow-page"><WorkflowHeader title={id?"Edit lead":"New lead"}/>
    {lead.loading?<p role="status">Loading lead…</p>:lead.error?<PageError message={lead.error} retry={lead.retry}/>:<Card><CardContent><SchemaForm controller={form} label={id?"Save changes":"Create lead"}/></CardContent></Card>}
  </div>;
}
