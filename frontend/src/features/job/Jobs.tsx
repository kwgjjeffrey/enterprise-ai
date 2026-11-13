import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Status, WorkflowHeader, WorkflowLink } from "@/components/workflow";
import { request, send, useApi } from "@/lib/api";
import { JobApplications } from "../application/Applications";
import { PageError } from "../talent/shared";
import { type Job, type JobSummary, jobStatuses, jobStatusLabel } from "./api";
import { jobPage } from "./schema";
import { SchemaForm } from "@/components/schema-fields";
import { usePageForm } from "@/lib/pages/use-form";
import { describePage } from "../chat/page-bridge";
import { PageFilters } from "@/components/page-filters";
import { usePageObservation, usePageParams } from "@/lib/pages/use-page";

export function JobList() {
  const { hash } = useLocation();
  const controls = usePageParams(jobPage, "list");
  const jobs = useApi<JobSummary[]>("/api/jobs?" + controls.query);
  usePageObservation(jobPage, "list", controls, jobs.data && {
    total: jobs.data.length, visibleCount: jobs.data.length, items: jobs.data,
  }, jobs.error);
  return <div className="talent-content workflow-page">
    <Card className="directory-card workflow-directory">
      <PageFilters controls={controls} actions={<WorkflowLink to="/jobs/new"><Plus aria-hidden="true" /> New job</WorkflowLink>} />
      {jobs.loading ? <p className="workflow-message" role="status">Loading jobs…</p>
        : jobs.error ? <PageError message={jobs.error} retry={jobs.retry} />
        : jobs.data?.length ? <Table aria-label="Jobs" className="workflow-table">
          <TableHeader><TableRow><TableHead>Job</TableHead><TableHead>Location</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>{jobs.data.map((job) => <TableRow key={job.id}>
            <TableCell><Link className="candidate-name" to={"/jobs/" + job.id + hash}>{job.title}</Link>{job.department && <p>{job.department}</p>}</TableCell>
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
  const location = useLocation();
  const controls = usePageParams(jobPage, "detail");
  usePageObservation(jobPage,"detail",controls,job.data?{record:job.data}:undefined,job.error,{enabled:describePage(location.pathname,location.search).asset_path===jobPage.asset_path});
  return <div className="talent-content workflow-page">

    {job.loading ? <p role="status">Loading job…</p> : job.error ? <PageError message={job.error} retry={job.retry} /> : job.data && <>
      <WorkflowHeader title={job.data.title} description={[job.data.department, job.data.location, job.data.employmentType].filter(Boolean).join(" · ")}
        actions={<><Status value={job.data.status}>{jobStatusLabel(job.data.status)}</Status><WorkflowLink to={"/jobs/" + id + "/edit"}>Edit job</WorkflowLink></>} />
      <Card><CardHeader><CardTitle><h2>Description</h2></CardTitle></CardHeader><CardContent className="workflow-prose">{job.data.description || "No description added."}</CardContent></Card>
      <Card><CardHeader><CardTitle><h2>Requirements</h2></CardTitle></CardHeader><CardContent className="workflow-prose">{job.data.requirements || "No requirements added."}</CardContent></Card>
      <JobApplications job={job.data} />
    </>}
  </div>;
}

export function EditJob() {
  const { id } = useParams();
  const job = useApi<Job>(id ? "/api/jobs/" + id : null);
  const navigate=useNavigate();
  const {hash}=useLocation();
  const form=usePageForm({page:jobPage,view:id?"edit":"new",initial:job.data?{...job.data}:{},ready:!job.loading,error:job.error,
    actions:{save:async values=>{
      const {id:_id,...draft}=values;
      const result=await send<Job>(id?"/api/jobs/"+id:"/api/jobs",id?"PUT":"POST",draft);
      await request("/api/jobs/"+result.id);
      navigate("/jobs/"+result.id+window.location.hash,{replace:true});return {id:result.id};
    }},
  });
  return <div className="talent-content workflow-page">

    <WorkflowHeader title={id ? "Edit job" : "New job"} />
    {job.loading ? <p role="status">Loading job…</p> : job.error ? <PageError message={job.error} retry={job.retry} /> : <Card><CardContent><SchemaForm controller={form} label={id ? "Save changes" : "Create job"} /></CardContent></Card>}
  </div>;
}
