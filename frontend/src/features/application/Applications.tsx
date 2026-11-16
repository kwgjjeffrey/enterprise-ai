import { useRef } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectGroup, SelectTrigger, SelectValue } from "@/components/omni/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormError, Status } from "@/components/workflow";
import { PageFilters } from "@/components/page-filters";
import { SemanticControl } from "@/components/semantic-control";
import { SchemaForm } from "@/components/schema-fields";
import { ApiError, request, send, useApi } from "@/lib/api";
import { usePageParams, usePageObservation } from "@/lib/pages/use-page";
import { usePageForm } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import { describePage } from "../chat/page-bridge";
import type { JobSummary } from "../job/api";
import type { TalentDetail, TalentPage } from "../talent/api";
import { PageError } from "../talent/shared";
import { applicationPath, stageLabel, stages, type Application, type ApplicationSummary, type Stage } from "./api";
import { applicationListPage, applicationColumns } from "./schema";
import {candidatePage} from "../talent/schema";
import {jobDetailPage} from "../job/schema";
function ApplicationTable({items}:{items:ApplicationSummary[]}){
  const {search,hash}=useLocation();
  if(!items.length)return <p className="workflow-message">No applications found.</p>;
  return <Table aria-label="Applications" className="workflow-table"><TableHeader><TableRow>{applicationColumns.map(column=><TableHead key={column.field}>{column.label}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{items.map(item=><TableRow key={item.id}>{applicationColumns.map(column=><TableCell key={column.field}>
      {column.field==="talentName"?<Link className="candidate-name" to={applicationPath(item.talentId,item.id)+search+hash}>{item.talentName}</Link>:column.field==="stage"?<Status value={item.stage}>{stageLabel(item.stage)}</Status>:item[column.field]}
    </TableCell>)}</TableRow>)}</TableBody></Table>;
}
export function ApplicationList(){
  const controls=usePageParams(applicationListPage,"main"),applications=useApi<ApplicationSummary[]>("/api/applications?"+controls.query);
  usePageObservation(applicationListPage,"main",controls,applications.data?{items:applications.data,total:applications.data.length,visibleCount:applications.data.length}:undefined,applications.error);
  return <div className="talent-content workflow-page"><Card className="directory-card workflow-directory"><PageFilters controls={controls}/>
    {applications.loading?<p className="workflow-message" role="status">Loading applications…</p>:applications.error?<PageError message={applications.error} retry={applications.retry}/>:applications.data&&<ApplicationTable items={applications.data}/>}
  </Card></div>;
}
export function JobApplications({job}:{job:JobSummary}){
  const applications=useApi<ApplicationSummary[]>("/api/applications?jobId="+job.id),go=useViewNavigation(),location=useLocation();
  const adding=new URLSearchParams(location.search).get("panel")==="add_candidate";
  return <Card><CardHeader><div className="workflow-section-heading"><CardTitle><h2>Applications</h2></CardTitle>
    {job.status==="open"&&!adding&&<Button size="sm" variant="outline" onClick={()=>go(jobDetailPage,"add_candidate",{id:job.id})}><Plus aria-hidden="true"/>Add candidate</Button>}
  </div></CardHeader>
    {adding&&<CardContent><AddCandidate jobId={job.id} existing={applications.data??[]} onCancel={()=>goToJob(job.id)} /></CardContent>}
    {applications.loading?<p className="workflow-message" role="status">Loading applications…</p>:applications.error?<PageError message={applications.error} retry={applications.retry}/>:applications.data&&<ApplicationTable items={applications.data}/>}
  </Card>;
  function goToJob(id:string){go(jobPageRef,"main",{id});}
}
import { jobDetailPage as jobPageRef } from "../job/schema";
function AddCandidate({jobId,existing,onCancel}:{jobId:string;existing:ApplicationSummary[];onCancel:()=>void}){
  const navigate=useNavigate(),{hash}=useLocation();
  const form=usePageForm({page:jobDetailPage,view:"add_candidate",options:()=>({candidates:options}),loaded:()=>results.loading?undefined:{error:results.error??""},actions:{save:async values=>{
    if(results.loading||results.error)throw new Error(results.error??"Candidate search is still loading.");
    if(!options.some(option=>option.value===values.talentId))throw new Error("Search for and select an available candidate.");
    const result=await send<{id:string}>("/api/applications","POST",{jobId,talentId:values.talentId});
    await request("/api/applications/"+result.id);
    navigate(applicationPath(String(values.talentId),result.id)+window.location.hash);return {id:result.id};
  }}});
  const results=useApi<TalentPage>("/api/talent?"+new URLSearchParams({q:String(form.values.q??"")}));
  const options=(results.data?.items??[]).filter(person=>!existing.some(item=>item.talentId===person.id)).map(person=>({value:person.id,label:person.name}));
  return <><FormError message={results.error??""}/>{results.loading&&<p role="status">Searching candidates…</p>}<SchemaForm controller={{...form,ready:form.ready&&!results.loading}} options={{candidates:options}} label="Create application" onCancel={onCancel}/></>;
}
const addApplication="add-application",talentProfile="talent-profile";
export function TalentApplicationControls({talentId,applications,selected,person}:{
  talentId:string;applications:ReturnType<typeof useApi<ApplicationSummary[]>>;selected?:ApplicationSummary;person?:TalentDetail;
}){
  const trigger=useRef<HTMLButtonElement>(null),{search,hash,pathname}=useLocation(),navigate=useNavigate();
  const [query,setQuery]=useSearchParams();
  const adding=query.get("panel")==="add_application",items=applications.data??[];
  function setAdding(open:boolean){const next=new URLSearchParams(search);if(open)next.set("panel","add_application");else next.delete("panel");navigate({pathname,search:next.toString(),hash:window.location.hash});}
  function select(id:string){if(id===addApplication){setAdding(true);return;}
    const next=new URLSearchParams(search);next.delete("panel");next.delete("applicationId");
    navigate({pathname:id===talentProfile?"/talent/"+talentId:applicationPath(talentId,id),search:next.toString(),hash});
  }
  return <div className="profile-application-controls"><div className="profile-selects">
    <Select value={selected?.id??talentProfile} disabled={!applications.data} onValueChange={id=>{if(id)select(id);}}>
      <SelectTrigger ref={trigger} aria-label="Application" className="profile-application-select"><SelectValue>{selected?.jobTitle??(applications.loading?"Loading applications…":"Talent profile")}</SelectValue></SelectTrigger>
      <SelectContent align="end" className="profile-application-menu"><SelectGroup><SelectItem value={talentProfile}>Talent profile</SelectItem>{items.map(item=><SelectItem key={item.id} value={item.id} textValue={item.jobTitle} className="profile-application-option">
        <span className="profile-application-choice"><span className="profile-application-job">{item.jobTitle}</span><Status value={item.stage}>{stageLabel(item.stage)}</Status></span>
      </SelectItem>)}</SelectGroup><SelectGroup><SelectItem value={addApplication}><span className="inline-flex items-center gap-2"><Plus aria-hidden="true"/>Add to job</span></SelectItem></SelectGroup></SelectContent>
    </Select>
    {selected&&<ApplicationStage key={selected.id} selected={selected} person={person} applications={items}/>}
  </div>
    {applications.error&&<FormError message={applications.error}/>}
    <Dialog open={adding} onOpenChange={setAdding}><DialogContent className="" finalFocus={trigger}><DialogHeader className=""><DialogTitle className="">Add to job</DialogTitle></DialogHeader>
      {adding&&<AddToJob talentId={talentId} existing={items} onCancel={()=>setAdding(false)} onCreated={id=>{applications.retry();navigate(applicationPath(talentId,id)+window.location.hash);}}/>}
    </DialogContent></Dialog>
  </div>;
}
function AddToJob({talentId,existing,onCancel,onCreated}:{talentId:string;existing:ApplicationSummary[];onCancel:()=>void;onCreated:(id:string)=>void}){
  const jobs=useApi<JobSummary[]>("/api/jobs?status=open");
  const options=(jobs.data??[]).filter(job=>!existing.some(item=>item.jobId===job.id)).map(job=>({value:job.id,label:[job.title,job.department].filter(Boolean).join(" · ")}));
  const form=usePageForm({page:candidatePage,view:"add_to_job",options:()=>({jobs:options}),ready:!jobs.loading,error:jobs.error,actions:{save:async values=>{
    if(!options.some(option=>option.value===values.jobId))throw new Error("Select an available open Job.");
    const result=await send<{id:string}>("/api/applications","POST",{talentId,jobId:values.jobId});
    await request("/api/applications/"+result.id);
    onCreated(result.id);return {id:result.id};
  }}});
  return <>{jobs.loading&&<p role="status">Loading open jobs…</p>}<SchemaForm controller={form} options={{jobs:options}} label="Create application" onCancel={onCancel}/></>;
}
function ApplicationStage({selected,person,applications}:{selected:ApplicationSummary;person?:TalentDetail;applications:ApplicationSummary[]}){
  const path="/api/applications/"+selected.id,current=useApi<Application>(path),location=useLocation();
  const active=describePage(location.pathname,location.search);
  const form=usePageForm({page:candidatePage,view:"resume",initial:{stage:current.data?.stage??selected.stage},ready:Boolean(current.data&&person),error:current.error,
    enabled:active.asset_path===candidatePage.asset_path&&active.view==="resume"&&!active.editor,
    loaded:current.data&&person?{record:person,application:current.data,applications}:undefined,
    actions:{change_stage:async values=>{
      const before=current.data?.stage??selected.stage;
      try{const saved=await send<Application>(path+"/stage","PATCH",{stage:values.stage,expectedStage:before});current.setData(saved);return {id:saved.id};}
      catch(error){form.change({stage:before});if(error instanceof ApiError&&error.status===409)current.retry();throw error;}
    }},
  });
  const stage=String(form.values.stage??current.data?.stage??selected.stage) as Stage;
  return <div className="profile-stage-control" data-status={stage}><SemanticControl field={candidatePage.views.resume.params.properties.stage} value={stage} required disabled={form.pending||current.loading||Boolean(current.error)} change={next=>{
    if(next&&next!==stage)void form.run("change_stage",{stage:next}).catch(()=>{});
  }}/><FormError message={form.error||current.error||""}/></div>;
}
