import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Choice, DirectoryFilters, Field, FormError, formatDate, Status, WorkflowHeader } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { Activities } from "../activity/Activities";
import type { JobSummary } from "../job/api";
import type { TalentPage } from "../talent/api";
import { PageError } from "../talent/shared";
import { applicationPath, stageLabel, stages, type Application, type ApplicationSummary } from "./api";

function ApplicationTable({ items }: { items: ApplicationSummary[] }) {
  const { hash } = useLocation();
  if (items.length === 0) return <p className="workflow-message">No applications found.</p>;
  return <Table aria-label="Applications" className="workflow-table">
    <TableHeader><TableRow><TableHead>Candidate</TableHead><TableHead>Job</TableHead><TableHead>Stage</TableHead></TableRow></TableHeader>
    <TableBody>{items.map((item) => <TableRow key={item.id}>
      <TableCell><Link className="candidate-name" to={applicationPath(item.talentId, item.id) + hash}>{item.talentName}</Link></TableCell>
      <TableCell>{item.jobTitle}</TableCell>
      <TableCell><Status value={item.stage}>{stageLabel(item.stage)}</Status></TableCell>
    </TableRow>)}</TableBody>
  </Table>;
}

export function ApplicationList() {
  const { search } = useLocation();
  const applications = useApi<ApplicationSummary[]>("/api/applications" + search);
  return <div className="talent-content workflow-page">
    <WorkflowHeader title="Applications" />
    <Card className="workflow-directory">
      <DirectoryFilters searchLabel="Search applications" filterLabel="Stage" filterKey="stage" options={stages} />
      {applications.loading ? <p className="workflow-message" role="status">Loading applications…</p>
        : applications.error ? <PageError message={applications.error} retry={applications.retry} />
        : applications.data && <ApplicationTable items={applications.data} />}
    </Card>
  </div>;
}

export function JobApplications({ job }: { job: JobSummary }) {
  const applications = useApi<ApplicationSummary[]>("/api/applications?jobId=" + job.id);
  const [adding, setAdding] = useState(false);
  return <Card>
    <CardHeader><div className="workflow-section-heading">
      <CardTitle><h2>Applications</h2></CardTitle>
      {job.status === "open" && !adding && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add candidate</Button>}
    </div></CardHeader>
    {adding && <CardContent><AddCandidate jobId={job.id} onCancel={() => setAdding(false)} existing={applications.data ?? []} /></CardContent>}
    {applications.loading ? <p className="workflow-message" role="status">Loading applications…</p>
      : applications.error ? <PageError message={applications.error} retry={applications.retry} />
      : applications.data && <ApplicationTable items={applications.data} />}
  </Card>;
}

function AddCandidate({ jobId, existing, onCancel }: { jobId: string; existing: ApplicationSummary[]; onCancel: () => void }) {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [talentId, setTalentId] = useState("");
  const results = useApi<TalentPage>("/api/talent?" + new URLSearchParams({ q: query }));
  const options = (results.data?.items ?? []).filter((person) => !existing.some((item) => item.talentId === person.id))
    .map((person) => ({ value: person.id, label: person.name }));
  const navigate = useNavigate();
  const { hash } = useLocation();
  const action = useAction();
  return <div className="workflow-form workflow-inset">
    <form className="workflow-actions" onSubmit={(event) => { event.preventDefault(); setTalentId(""); setQuery(draft.trim()); }}>
      <Field label="Find a candidate"><Input type="search" value={draft} maxLength={120} onChange={(event) => setDraft(event.target.value)} /></Field>
      <Button type="submit" variant="outline" className="self-end">Search</Button>
    </form>
    {results.loading ? <p role="status">Searching candidates…</p> : results.error ? <FormError message={results.error} />
      : options.length ? <Choice label="Candidate" value={talentId} options={[{ value: "", label: "Select a candidate" }, ...options]} onChange={setTalentId} />
      : <p className="workflow-muted">No matching candidates available. Try another name.</p>}
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="button" disabled={action.pending || !options.some(({ value }) => value === talentId)} onClick={() => void action.run(async () => {
        const created = await send<{ id: string }>("/api/applications", "POST", { talentId, jobId });
        navigate(applicationPath(talentId, created.id) + hash);
      })}>Create application</Button>
      <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel}>Cancel</Button>
    </div>
  </div>;
}

export function TalentApplications({ talentId, applicationId }: { talentId: string; applicationId?: string }) {
  const applications = useApi<ApplicationSummary[]>("/api/applications?talentId=" + talentId);
  const [adding, setAdding] = useState(false);
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const existing = applications.data ?? [];
  const selected = existing.find(({ id }) => id === applicationId);
  function select(id: string) {
    setAdding(false);
    navigate({ pathname: id ? applicationPath(talentId, id) : "/talent/" + talentId, search, hash });
  }
  return <>
    <Card>
      <CardHeader><div className="workflow-section-heading">
        <CardTitle><h2>Recruiting</h2></CardTitle>
        {applications.data && !adding && <Button size="sm" variant="outline" onClick={() => setAdding(true)}><Plus aria-hidden="true" /> Add to job</Button>}
      </div></CardHeader>
      <CardContent className="workflow-form">
        {applications.loading ? <p role="status">Loading applications…</p>
          : applications.error ? <PageError message={applications.error} retry={applications.retry} />
          : <>
            {existing.length > 0 ? <Choice label="Application" value={selected?.id ?? ""} onChange={select}
              options={[{ value: "", label: "Talent profile" }, ...existing.map((item) => ({ value: item.id, label: item.jobTitle }))]} />
              : <p className="workflow-muted">This candidate has no applications yet.</p>}
            {applicationId && !selected && <FormError message="This application could not be found for this candidate." />}
          </>}
        {adding && <AddToJob talentId={talentId} existing={existing} onCancel={() => setAdding(false)} onCreated={(id) => {
          applications.retry();
          select(id);
        }} />}
      </CardContent>
    </Card>
    {selected && <div className="workflow-page" key={selected.id}>
      <ApplicationDetails id={selected.id} onStageChange={applications.retry} />
      <Activities applicationId={selected.id} />
    </div>}
  </>;
}

function AddToJob({ talentId, existing, onCancel, onCreated }: {
  talentId: string; existing: ApplicationSummary[]; onCancel: () => void; onCreated: (id: string) => void;
}) {
  const jobs = useApi<JobSummary[]>("/api/jobs?status=open");
  const [jobId, setJobId] = useState("");
  const action = useAction();
  const options = (jobs.data ?? []).filter((job) => !existing.some((item) => item.jobId === job.id))
    .map((job) => ({ value: job.id, label: [job.title, job.department].filter(Boolean).join(" · ") }));
  return <form className="workflow-form workflow-inset" onSubmit={(event) => {
    event.preventDefault();
    void action.run(async () => {
      const created = await send<{ id: string }>("/api/applications", "POST", { talentId, jobId });
      onCreated(created.id);
    });
  }}>
    {jobs.loading ? <p role="status">Loading open jobs…</p> : jobs.error ? <FormError message={jobs.error} />
      : options.length ? <Choice label="Job" value={jobId} options={[{ value: "", label: "Select a job" }, ...options]} onChange={setJobId} />
      : <p className="workflow-muted">No other open jobs are available for this candidate.</p>}
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="submit" disabled={action.pending || !options.some(({ value }) => value === jobId)}>Create application</Button>
      <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

function ApplicationDetails({ id, onStageChange }: { id: string; onStageChange: () => void }) {
  const application = useApi<Application>("/api/applications/" + id);
  const [next, setNext] = useState("");
  const action = useAction();
  const item = application.data;
  return <>
    <Card>
      <CardHeader><div className="workflow-section-heading">
        <CardTitle><h2>{item?.jobTitle ?? "Application"}</h2></CardTitle>
        {item && <Status value={item.stage}>{stageLabel(item.stage)}</Status>}
      </div></CardHeader>
      <CardContent className="workflow-form">
        {application.loading ? <p role="status">Loading application…</p>
          : application.error ? <PageError message={application.error} retry={application.retry} /> : item && <>
            <form className="workflow-actions" onSubmit={(event) => {
              event.preventDefault();
              void action.run(async () => {
                await send<Application>("/api/applications/" + id + "/stage", "PATCH", { stage: next, expectedStage: item.stage });
                setNext("");
                application.retry();
                onStageChange();
              });
            }}>
              <Choice label="Change stage" value={next || item.stage} options={stages} onChange={setNext} disabled={action.pending} />
              <Button type="submit" variant="outline" className="self-end" disabled={action.pending || !next || next === item.stage}>Update stage</Button>
            </form>
            <FormError message={action.error} />
            {action.error && <Button variant="ghost" className="justify-self-start" onClick={application.retry}>Reload application</Button>}
            <div className="workflow-form"><h3 className="font-semibold">Stage history</h3>
              <ol className="workflow-history">{item.stageHistory.map((change) => <li key={change.id}>
                <span>{change.fromStage ? `${stageLabel(change.fromStage)} → ${stageLabel(change.toStage)}` : `Created in ${stageLabel(change.toStage)}`}</span>
                <time dateTime={new Date(change.changedAt).toISOString()}>{formatDate(change.changedAt)}</time>
              </li>)}</ol>
            </div>
          </>}
      </CardContent>
    </Card>
  </>;
}
