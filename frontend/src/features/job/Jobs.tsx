import { useSemanticObject } from "@/features/chat/object-context";
import { recordObject } from "@/features/chat/semantic-objects";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Status, WorkflowHeader, WorkflowLink } from "@/components/workflow";
import { request, send, useApi } from "@/lib/api";
import { JobApplications } from "../application/Applications";
import { emptyPipeline, type JobPipeline } from "../application/api";
import { PageError } from "../talent/shared";
import { type Job, type JobSummary, jobStatuses, jobStatusLabel } from "./api";
import {jobPeopleFields} from "./record.schema";
import { jobListPage,jobDetailPage,jobCreatePage,jobEditPage } from "./schema";
import { SchemaForm } from "@/components/schema-fields";
import { usePageForm } from "@/lib/pages/use-form";
import { describePage } from "../chat/page-bridge";
import { PageFilters } from "@/components/page-filters";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";
import {departmentChoices,type Departments} from "@/components/omni/department-source";

export function JobList() {
  const { hash } = useLocation();
  const controls = usePageParams(jobListPage, "main");
  const jobs = useApi<JobSummary[]>("/api/jobs?" + controls.query);
  const departments=useApi<Departments>("/api/config/departments");
  usePageObservation(jobListPage, "main", controls, jobs.data && {
    total: jobs.data.length, visibleCount: jobs.data.length, items: jobs.data,
  }, jobs.error);
  return <div className="talent-content workflow-page">
    <Card className="directory-card workflow-directory">
      <PageFilters controls={controls} choices={{departments:departmentChoices(departments.data)}} clearFilters actions={<WorkflowLink to="/recruitment/jobs/new"><Plus aria-hidden="true" /> New job</WorkflowLink>} />
      {jobs.loading ? <p className="workflow-message" role="status">Loading jobs…</p>
        : jobs.error ? <PageError message={jobs.error} retry={jobs.retry} />
        : jobs.data?.length ? <Table aria-label="Jobs" className="workflow-table">
          <TableHeader><TableRow><TableHead>Job</TableHead><TableHead>Location</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>{jobs.data.map((job) => <TableRow key={job.id}>
            <TableCell><Link className="candidate-name" to={"/recruitment/jobs/" + job.id + hash}>{job.title}</Link>{job.department && <p>{job.department}</p>}</TableCell>
            <TableCell>{job.location || "—"}{job.employmentType && <p>{job.employmentType}</p>}</TableCell>
            <TableCell><Status value={job.status}>{jobStatusLabel(job.status)}</Status></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <p className="workflow-message">No jobs found.</p>}
    </Card>
  </div>;
}

export function JobDetail() {
  const { id } = useParams();
  const job = useApi<Job>("/api/jobs/" + id);
  useSemanticObject(() => job.data && job.data.id === id && !job.error
    ? recordObject("job", job.data.id, job.data.title) : null);
  const applicants = useApi<JobPipeline[]>("/api/applications/pipeline?jobId="+id);
  const people=useApi<{id:string;displayName:string}[]>("/api/evaluators");
  const name=(ids:(string|null)[])=>ids.filter(Boolean).map(id=>people.data?.find(p=>p.id===id)?.displayName??id).join(", ")||"—";
  const location = useLocation();
  const controls = usePageParams(jobDetailPage, "main");
  usePageObservation(jobDetailPage,"main",controls,job.data&&applicants.data?{record:job.data,pipeline:applicants.data[0]??emptyPipeline()}:undefined,job.error||applicants.error,{enabled:describePage(location.pathname,location.search).asset_path===jobDetailPage.asset_path});
  return <div className="talent-content workflow-page">

    {job.loading ? <p role="status">Loading job…</p> : job.error ? <PageError message={job.error} retry={job.retry} /> : job.data && <>
      <WorkflowHeader title={job.data.title} description={[job.data.department, job.data.location, job.data.employmentType].filter(Boolean).join(" · ")}
        actions={<><Status value={job.data.status}>{jobStatusLabel(job.data.status)}</Status><WorkflowLink to={"/recruitment/jobs/" + id + "/edit"}>Edit job</WorkflowLink></>} />
      <JobApplications job={job.data} counts={applicants.data?.[0]??emptyPipeline()} loading={applicants.loading} error={applicants.error} retry={applicants.retry}/>
      <Card><CardHeader><CardTitle><h2>Description</h2></CardTitle></CardHeader><CardContent className="workflow-prose">{job.data.description || "No description added."}</CardContent></Card>
      <Card><CardHeader><CardTitle><h2>Requirements</h2></CardTitle></CardHeader><CardContent className="workflow-prose">{job.data.requirements || "No requirements added."}</CardContent></Card>
      <Card><CardHeader><CardTitle><h2>Hiring team</h2></CardTitle></CardHeader><CardContent><dl className="workflow-fields">{Object.entries(jobPeopleFields).map(([key,field])=><div key={key}><dt>{field.ui?.label}</dt><dd>{name(Array.isArray(job.data![key as keyof Job])?job.data![key as keyof Job] as string[]:[job.data![key as keyof Job] as string|null])}</dd></div>)}</dl><p className="workflow-muted">Resume evaluators and interviewers are scheduling defaults. Access comes from the owner, collaborators and hiring manager.</p></CardContent></Card>
    </>}
  </div>;
}

export function EditJob() {
  const { id } = useParams();
  const job = useApi<Job>(id ? "/api/jobs/" + id : null);
  const people=useApi<{id:string;displayName:string;email:string}[]>("/api/evaluators");
  const departments=useApi<Departments>("/api/config/departments");
  const session=useApi<{user:{id:string}|null}>("/api/auth/session");
  const options=()=>({people:(people.data??[]).map(p=>({value:p.id,label:p.displayName+" · "+p.email})),departments:departmentChoices(departments.data)});
  const navigate=useNavigate();
  const {hash}=useLocation();
  const form=usePageForm({page:id?jobEditPage:jobCreatePage,view:"main",initial:job.data?{...job.data}:{ownerId:session.data?.user?.id??null},ready:!job.loading&&!people.loading&&!session.loading&&!departments.loading,error:job.error||people.error||session.error||departments.error,options,
    actions:{save:async values=>{
      const {id:_id,...draft}=values;
      const result=await send<Job>(id?"/api/jobs/"+id:"/api/jobs",id?"PUT":"POST",draft);
      const actor=session.data?.user?.id;
      const canRead=!actor||result.ownerId===actor||result.hiringManagerId===actor||result.collaboratorIds.includes(actor);
      if(canRead)await request("/api/jobs/"+result.id);
      navigate((canRead?"/recruitment/jobs/"+result.id:"/recruitment/jobs")+window.location.hash,{replace:true});return {id:result.id};
    }},
  });
  return <div className="talent-content workflow-page">

    <WorkflowHeader title={id ? "Edit job" : "New job"} />
    {job.loading ? <p role="status">Loading job…</p> : job.error ? <PageError message={job.error} retry={job.retry} /> : <Card><CardContent><SchemaForm controller={form} label={id ? "Save changes" : "Create job"} /></CardContent></Card>}
  </div>;
}
