import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { Choice, DirectoryFilters, Field, FormError, inputText, Status, WorkflowHeader, WorkflowLink } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { JobApplications } from "../application/Applications";
import { PageError } from "../talent/shared";
import { type Job, type JobSummary, jobStatuses, jobStatusLabel } from "./api";
import { useAssetPageBridge } from "../chat/use-asset-page";
import pageAssets from "../../generated/page-assets.json";
const asset = pageAssets["recruitment/jobs"];

export function JobList() {
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const jobs = useApi<JobSummary[]>("/api/jobs" + search);
  const query = new URLSearchParams(search);
  const params = { q: query.get("q") ?? "", status: query.get("status") ?? "" };
  useAssetPageBridge({
    asset, handler:"job", query, params, error: jobs.error,
    state: jobs.data ? { total: jobs.data.length, visibleCount: jobs.data.length } : undefined,
    patch: (values) => {
      const next = new URLSearchParams(search);
      for (const [name, value] of Object.entries(values)) {
        if (name !== "q" && name !== "status") throw new Error(`Unknown Job filter "${name}".`);
        if (value === "" || value === null) next.delete(name);
        else if (typeof value === "string") next.set(name, value);
        else throw new Error(`Invalid Job filter "${name}".`);
      }
      return next;
    },
    apply: (next) => navigate({ pathname: "/jobs", search: next.toString(), hash: window.location.hash }),
  });
  return <div className="talent-content workflow-page">
    <WorkflowHeader title="Jobs" actions={<WorkflowLink to="/jobs/new"><Plus aria-hidden="true" /> New job</WorkflowLink>} />
    <Card className="workflow-directory">
      <DirectoryFilters searchLabel="Search jobs" filterLabel="Status" options={jobStatuses} />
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
  return <div className="talent-content workflow-page">
    <WorkflowLink to="/jobs" back>Back to jobs</WorkflowLink>
    {job.loading ? <p role="status">Loading job…</p> : job.error ? <PageError message={job.error} retry={job.retry} /> : job.data && <>
      <WorkflowHeader title={job.data.title} description={[job.data.department, job.data.location, job.data.employmentType].filter(Boolean).join(" · ")}
        actions={<><Status value={job.data.status}>{jobStatusLabel(job.data.status)}</Status><WorkflowLink to={"/jobs/" + id + "/edit"}>Edit job</WorkflowLink></>} />
      <Card><CardHeader><CardTitle><h2>Description</h2></CardTitle></CardHeader><CardContent className="workflow-prose">{job.data.description || "No description added."}</CardContent></Card>
      <Card><CardHeader><CardTitle><h2>Requirements</h2></CardTitle></CardHeader><CardContent className="workflow-prose">{job.data.requirements || "No requirements added."}</CardContent></Card>
      <JobApplications job={job.data} />
    </>}
  </div>;
}

function JobForm({ job }: { job?: Job }) {
  const [status, setStatus] = useState<string>(job?.status ?? "draft");
  const navigate = useNavigate();
  const { hash } = useLocation();
  const action = useAction();
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const result = await send<Job>(job ? "/api/jobs/" + job.id : "/api/jobs", job ? "PUT" : "POST", {
        title: inputText(form, "title"), department: inputText(form, "department"),
        location: inputText(form, "location"), employmentType: inputText(form, "employmentType"),
        description: inputText(form, "description"), requirements: inputText(form, "requirements"), status,
      });
      navigate("/jobs/" + result.id + hash, { replace: true });
    });
  }
  return <Card><CardContent>
    <form onSubmit={save} className="workflow-form">
      <Field label="Job title"><Input name="title" required maxLength={180} defaultValue={job?.title} /></Field>
      <div className="workflow-fields">
        <Field label="Department"><Input name="department" maxLength={120} defaultValue={job?.department} /></Field>
        <Field label="Location"><Input name="location" maxLength={120} defaultValue={job?.location} /></Field>
        <Field label="Employment type"><Input name="employmentType" maxLength={80} defaultValue={job?.employmentType} /></Field>
        <Choice label="Status" value={status} options={jobStatuses} onChange={setStatus} />
      </div>
      <Field label="Description"><Textarea className="" name="description" maxLength={12000} defaultValue={job?.description} /></Field>
      <Field label="Requirements"><Textarea className="" name="requirements" maxLength={12000} defaultValue={job?.requirements} /></Field>
      <FormError message={action.error} />
      <div className="workflow-actions"><Button type="submit" disabled={action.pending}>{action.pending ? "Saving…" : job ? "Save changes" : "Create job"}</Button></div>
    </form>
  </CardContent></Card>;
}

export function EditJob() {
  const { id } = useParams();
  const job = useApi<Job>(id ? "/api/jobs/" + id : null);
  return <div className="talent-content workflow-page">
    <WorkflowLink to={id ? "/jobs/" + id : "/jobs"} back>{id ? "Back to job" : "Back to jobs"}</WorkflowLink>
    <WorkflowHeader title={id ? "Edit job" : "New job"} />
    {job.loading ? <p role="status">Loading job…</p> : job.error ? <PageError message={job.error} retry={job.retry} /> : <JobForm key={id ?? "new"} job={job.data} />}
  </div>;
}
