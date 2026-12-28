import {ApplicationMenu} from "./ApplicationMenu";
import {channelSourceChoices,defaultChannelSource,type ChannelSources} from "@/components/omni/channel-source";
import { useRef } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { Plus, BriefcaseBusiness } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FormError, Status } from "@/components/workflow";
import { PageFilters } from "@/components/page-filters";
import { SchemaForm } from "@/components/schema-fields";
import { request, send, useApi } from "@/lib/api";
import { usePageParams, usePageObservation } from "@/lib/pages/use-page";
import { usePageForm } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import type { JobSummary } from "../job/api";
import type { TalentDetail, TalentPage } from "../talent/api";
import { CandidateCells } from "../talent/CandidateCells";
import { Tabs } from "@/components/omni/navigation";
import { Tooltip, TooltipProvider, TooltipTrigger, TooltipContent } from "@/components/ui/tooltip";
import { PageError } from "../talent/shared";
import { applicationPath, stageLabel, type Application, type ApplicationSummary, type ApplicationListItem, type JobPipeline, type PipelineCounts, totalPipeline, emptyPipeline, pipelineItems, applicationListPath, type Stage } from "./api";
import { applicationListPage } from "./schema";
import {candidatePage} from "../talent/schema";
import {jobDetailPage} from "../job/schema";
function ApplicationTable({items}:{items:ApplicationListItem[]}){
  const {search,hash}=useLocation();
  if(!items.length)return <div className="state-panel"><strong>No matching applications</strong></div>;
  return <Table aria-label="Application candidates" className="candidate-table"><TableHeader><TableRow><TableHead className="candidate-overview-col">Name &amp; overview</TableHead><TableHead className="candidate-work-col">Work experience</TableHead><TableHead>Education</TableHead></TableRow></TableHeader>
    <TableBody>{items.map(item=><TableRow key={item.id}><CandidateCells candidate={item.candidate} showTags={false} href={applicationPath(item.talentId,item.id)+search+hash} context={<>
      <p className="application-job-title">{[item.jobTitle,stageLabel(item.stage),item.status==="archived"?"Archived":""].filter(Boolean).join(" · ")}</p>
      {item.archiveReasons.length>0&&<p className="application-archive-reasons">{item.archiveReasons.join(" · ")}</p>}
    </>}/></TableRow>)}</TableBody></Table>;
}
export function PipelineLinks({counts,jobId}:{counts:PipelineCounts;jobId:string}){
  const {hash}=useLocation();
  return <nav className="pipeline-links" aria-label="Application pipeline">{pipelineItems(counts).map(item=><Link key={item.value} to={applicationListPath(jobId,item.value)+hash} className="pipeline-stat"><strong>{item.count}</strong><span>{item.label}</span></Link>)}</nav>;
}
export function ApplicationList(){
  const controls=usePageParams(applicationListPage,"main"),{params}=controls;
  const listQuery=new URLSearchParams(controls.query);listQuery.set("status",String(params.status));
  const applications=useApi<ApplicationListItem[]>("/api/applications?"+listQuery);
  const jobs=useApi<JobPipeline[]>("/api/applications/pipeline"+(params.talentId?"?talentId="+params.talentId:""));
  const selectedJob=jobs.data?.find(job=>job.jobId===params.jobId);
  const counts=params.jobId?(selectedJob??emptyPipeline()):totalPipeline(jobs.data??[]);
  const selected=params.status==="archived"?"archived":String(params.stage??"all_active");
  const error=applications.error||jobs.error;
  usePageObservation(applicationListPage,"main",controls,applications.data&&jobs.data?{items:applications.data,total:applications.data.length,visibleCount:applications.data.length,jobs:jobs.data,pipeline:counts}:undefined,error);
  const content=applications.loading?<p className="workflow-message" role="status">Loading applications…</p>:applications.error?<PageError message={applications.error} retry={applications.retry}/>:applications.data&&<><ApplicationTable items={applications.data}/><div className="directory-footer"><p>{applications.data.length} {applications.data.length===1?"application":"applications"}</p></div></>;
  return <div className="talent-content application-workspace">
    <Card className="application-jobs"><div className="application-jobs-heading"><BriefcaseBusiness size={16}/><h2>Jobs</h2></div>
      {jobs.loading?<p className="workflow-message" role="status">Loading jobs…</p>:jobs.error?<PageError message={jobs.error} retry={jobs.retry}/>:<TooltipProvider><nav aria-label="Filter applications by job">
        <Button variant="ghost" className="application-job" aria-current={!params.jobId?"true":undefined} onClick={()=>controls.change({jobId:""})}><span>All jobs</span><span className="application-job-count">{totalPipeline(jobs.data??[]).active+totalPipeline(jobs.data??[]).archived}</span></Button>
        {jobs.data?.map(job=><Tooltip key={job.jobId}><TooltipTrigger render={<Button variant="ghost" className="application-job" aria-label={job.jobTitle} aria-current={job.jobId===params.jobId?"true":undefined} onClick={()=>controls.change({jobId:job.jobId})}/>}><span className="application-job-name">{job.jobTitle}</span><span className="application-job-count" aria-hidden="true">{job.active+job.archived}</span></TooltipTrigger><TooltipContent className="application-job-tooltip" side="right">{job.jobTitle}</TooltipContent></Tooltip>)}
        {!jobs.data?.length&&<p className="workflow-message">No jobs available.</p>}
      </nav></TooltipProvider>}
    </Card>
    <div className="application-main">
      <Card className="directory-card application-directory"><div className="application-pipeline" aria-busy={jobs.loading}>
        <Tabs label="Application pipeline" value={selected} onChange={value=>controls.change({status:value==="archived"?"archived":"active",stage:value==="archived"||value==="all_active"?null:value})} items={pipelineItems(counts).map(item=>({value:item.value,label:<span className="pipeline-stat"><strong>{jobs.loading?"—":item.count}</strong><span>{item.label}</span></span>,content:item.value===selected?<><PageFilters controls={controls}/>{content}</>:null,disabled:jobs.loading||Boolean(jobs.error)}))}/>
      </div></Card>
    </div>
  </div>;
}
export function JobApplications({job,counts,loading,error,retry}:{job:JobSummary;counts:PipelineCounts;loading:boolean;error?:string;retry:()=>void}){
  const go=useViewNavigation(),location=useLocation();
  const adding=new URLSearchParams(location.search).get("panel")==="add_candidate";
  const existing=useApi<ApplicationSummary[]>(adding?"/api/applications?jobId="+job.id:null);
  return <Card><CardHeader><div className="workflow-section-heading"><CardTitle><h2>Application pipeline</h2></CardTitle>
    {job.status==="open"&&!adding&&<Button size="sm" variant="outline" onClick={()=>go(jobDetailPage,"add_candidate",{id:job.id})}><Plus aria-hidden="true"/>Add candidate</Button>}
  </div></CardHeader>
    {adding&&<CardContent>{existing.loading?<p role="status">Loading candidates…</p>:existing.error?<PageError message={existing.error} retry={existing.retry}/>:<AddCandidate jobId={job.id} existing={existing.data??[]} onCancel={()=>go(jobPageRef,"main",{id:job.id})}/>}</CardContent>}
    {loading?<p className="workflow-message" role="status">Loading pipeline…</p>:error?<PageError message={error} retry={retry}/>:<CardContent><PipelineLinks counts={counts} jobId={job.id}/></CardContent>}
  </Card>;
}
import { jobDetailPage as jobPageRef } from "../job/schema";
function AddCandidate({jobId,existing,onCancel}:{jobId:string;existing:ApplicationSummary[];onCancel:()=>void}){
  const navigate=useNavigate(),sources=useApi<ChannelSources>("/api/config/channel-sources");
  const form=usePageForm({page:jobDetailPage,view:"add_candidate",initial:{channelSourceId:defaultChannelSource(sources.data)},ready:Boolean(sources.data),error:sources.error,options:()=>({candidates:options,channelSources:channelSourceChoices(sources.data)}),loaded:()=>results.loading?undefined:{error:results.error??""},actions:{save:async values=>{
    if(results.loading||results.error)throw new Error(results.error??"Candidate search is still loading.");
    if(!options.some(option=>option.value===values.talentId))throw new Error("Search for and select an available candidate.");
    const result=await send<{id:string}>("/api/applications","POST",{jobId,talentId:values.talentId,channelSourceId:values.channelSourceId});
    await request("/api/applications/"+result.id);
    navigate(applicationPath(String(values.talentId),result.id)+window.location.hash);return {id:result.id};
  }}});
  const results=useApi<TalentPage>("/api/talent?"+new URLSearchParams({q:String(form.values.q??"")}));
  const options=(results.data?.items??[]).filter(person=>!existing.some(item=>item.talentId===person.id)).map(person=>({value:person.id,label:person.name}));
  return <><FormError message={results.error??""}/>{results.loading&&<p role="status">Searching candidates…</p>}<SchemaForm controller={{...form,ready:form.ready&&!results.loading}} options={{candidates:options,channelSources:channelSourceChoices(sources.data)}} label="Create application" onCancel={onCancel}/></>;
}
const addApplication="add-application",talentProfile="talent-profile";
export function TalentApplicationControls({talentId,applications,selected,person,activityCounts,activityCountError}:{
  talentId:string;applications:ReturnType<typeof useApi<ApplicationSummary[]>>;selected?:ApplicationSummary;person?:TalentDetail;activityCounts?:import("./api").ActivityCounts;activityCountError?:string;
}){
  const trigger=useRef<HTMLButtonElement>(null),{search,hash,pathname}=useLocation(),navigate=useNavigate();
  const [query]=useSearchParams();const adding=query.get("panel")==="add_application",items=applications.data??[];
  function setAdding(open:boolean){const next=new URLSearchParams(search);if(open)next.set("panel","add_application");else next.delete("panel");navigate({pathname,search:next.toString(),hash:window.location.hash});}
  function select(id:string,panel?:string){const next=new URLSearchParams(search);next.delete("panel");next.delete("applicationId");if(panel)next.set("panel",panel);navigate({pathname:id==="talent-profile"?"/recruitment/talent/"+talentId:applicationPath(talentId,id),search:next.toString(),hash});}
  return <div className="profile-application-controls"><ApplicationMenu trigger={trigger} items={items} selected={selected} person={person} activityCounts={activityCounts} activityCountError={activityCountError} loading={applications.loading} error={applications.error} retry={applications.retry} onSaved={saved=>applications.setData(items.map(a=>a.id===saved.id?saved:a))} onSelect={select} onAdd={()=>setAdding(true)}/>
    <Dialog open={adding} onOpenChange={setAdding}><DialogContent className="" finalFocus={trigger}><DialogHeader className=""><DialogTitle className="">Add to job</DialogTitle></DialogHeader>
      {adding&&<AddToJob talentId={talentId} sourceApplicationId={selected?.id} existing={items} onCancel={()=>setAdding(false)} onCreated={id=>{applications.retry();navigate(applicationPath(talentId,id)+window.location.hash);}}/>}
    </DialogContent></Dialog>
  </div>;
}
function AddToJob({talentId,sourceApplicationId,existing,onCancel,onCreated}:{talentId:string;sourceApplicationId?:string;existing:ApplicationSummary[];onCancel:()=>void;onCreated:(id:string)=>void}){
  const jobs=useApi<JobSummary[]>("/api/jobs?status=open"),sources=useApi<ChannelSources>("/api/config/channel-sources");
  const options=(jobs.data??[]).filter(job=>!existing.some(item=>item.jobId===job.id)).map(job=>({value:job.id,label:[job.title,job.department].filter(Boolean).join(" · ")}));
  const form=usePageForm({page:candidatePage,view:"add_to_job",initial:{channelSourceId:defaultChannelSource(sources.data,Boolean(sourceApplicationId))},options:()=>({jobs:options,channelSources:channelSourceChoices(sources.data)}),ready:!jobs.loading&&Boolean(sources.data),error:jobs.error??sources.error,actions:{save:async values=>{
    if(!options.some(option=>option.value===values.jobId))throw new Error("Select an available open Job.");
    const result=await send<{id:string}>("/api/applications","POST",{talentId,jobId:values.jobId,channelSourceId:values.channelSourceId,sourceApplicationId});
    await request("/api/applications/"+result.id);
    onCreated(result.id);return {id:result.id};
  }}});
  return <>{jobs.loading&&<p role="status">Loading open jobs…</p>}<SchemaForm controller={form} options={{jobs:options,channelSources:channelSourceChoices(sources.data)}} label="Create application" onCancel={onCancel}/></>;
}
