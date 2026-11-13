import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Choice, DirectoryFilters, Field, FormError, Status } from "@/components/workflow";
import { ApiError, send, useAction, useApi } from "@/lib/api";
import type { JobSummary } from "../job/api";
import type { TalentPage } from "../talent/api";
import { PageError } from "../talent/shared";
import { applicationPath, stageLabel, stages, type Application, type ApplicationSummary, type Stage } from "./api";

function ApplicationTable({ items }: { items: ApplicationSummary[] }) {
  const { search, hash } = useLocation();
  if (items.length === 0) return <p className="workflow-message">No applications found.</p>;
  return <Table aria-label="Applications" className="workflow-table">
    <TableHeader><TableRow><TableHead>Candidate</TableHead><TableHead>Job</TableHead><TableHead>Stage</TableHead></TableRow></TableHeader>
    <TableBody>{items.map((item) => <TableRow key={item.id}>
      <TableCell><Link className="candidate-name" to={applicationPath(item.talentId, item.id) + search + hash}>{item.talentName}</Link></TableCell>
      <TableCell>{item.jobTitle}</TableCell>
      <TableCell><Status value={item.stage}>{stageLabel(item.stage)}</Status></TableCell>
    </TableRow>)}</TableBody>
  </Table>;
}

export function ApplicationList() {
  const { search } = useLocation();
  const applications = useApi<ApplicationSummary[]>("/api/applications" + search);
  return <div className="talent-content workflow-page">
    <Card className="directory-card workflow-directory">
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

const addApplication = "add-application";
const talentProfile = "talent-profile";

export function TalentApplicationControls({ talentId, applications, selected }: {
  talentId: string;
  applications: ReturnType<typeof useApi<ApplicationSummary[]>>;
  selected?: ApplicationSummary;
}) {
  const [adding, setAdding] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const { search, hash } = useLocation();
  const navigate = useNavigate();
  const items = applications.data ?? [];

  function select(id: string) {
    if (id === addApplication) {
      setAdding(true);
      return;
    }
    navigate({ pathname: id === talentProfile ? "/talent/" + talentId : applicationPath(talentId, id), search, hash });
  }

  return <div className="profile-application-controls">
    <div className="profile-selects">
      <Select value={selected?.id ?? talentProfile} disabled={!applications.data} onValueChange={(id, event) => {
        if (id && event.reason === "item-press") select(id);
      }}>
        <SelectTrigger ref={trigger} aria-label="Application" className="profile-application-select">
          <SelectValue>{selected?.jobTitle ?? (applications.loading ? "Loading applications…" : "Talent profile")}</SelectValue>
        </SelectTrigger>
        <SelectContent align="end" alignItemWithTrigger={false}>
          <SelectItem value={talentProfile}>Talent profile</SelectItem>
          {items.map((item) => <SelectItem key={item.id} value={item.id}>{item.jobTitle}</SelectItem>)}
          <SelectSeparator />
          <SelectItem value={addApplication}><Plus aria-hidden="true" /> Add to job</SelectItem>
        </SelectContent>
      </Select>
      {selected && <ApplicationStage key={selected.id} selected={selected} />}
    </div>
    {applications.error && <div className="workflow-actions">
      <FormError message={applications.error} />
      <Button type="button" size="sm" variant="ghost" onClick={applications.retry}>Retry</Button>
    </div>}
    <Dialog open={adding} onOpenChange={setAdding}>
      <DialogContent className="" finalFocus={trigger}>
        <DialogHeader className=""><DialogTitle className="">Add to job</DialogTitle></DialogHeader>
        {adding && <AddToJob talentId={talentId} existing={items} onCancel={() => setAdding(false)} onCreated={(id) => {
          setAdding(false);
          applications.retry();
          navigate({ pathname: applicationPath(talentId, id), search, hash });
        }} />}
      </DialogContent>
    </Dialog>
  </div>;
}

function AddToJob({ talentId, existing, onCancel, onCreated }: {
  talentId: string; existing: ApplicationSummary[]; onCancel: () => void; onCreated: (id: string) => void;
}) {
  const jobs = useApi<JobSummary[]>("/api/jobs?status=open");
  const [jobId, setJobId] = useState("");
  const action = useAction();
  const options = (jobs.data ?? []).filter((job) => !existing.some((item) => item.jobId === job.id))
    .map((job) => ({ value: job.id, label: [job.title, job.department].filter(Boolean).join(" · ") }));
  return <form className="workflow-form" onSubmit={(event) => {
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

function ApplicationStage({ selected }: { selected: ApplicationSummary }) {
  const path = "/api/applications/" + selected.id;
  const current = useApi<Application>(path);
  const [saved, setSaved] = useState<Stage>();
  const action = useAction();
  const stage = saved ?? current.data?.stage ?? selected.stage;

  return <div className="profile-stage-control">
    <Select value={stage} disabled={action.pending || current.loading || Boolean(current.error)} onValueChange={(next) => {
      if (!next || next === stage) return;
      void action.run(async () => {
        try {
          const updated = await send<Application>(path + "/stage", "PATCH", { stage: next, expectedStage: stage });
          setSaved(updated.stage);
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            setSaved(undefined);
            current.retry();
          }
          throw error;
        }
      });
    }}>
      <SelectTrigger aria-label="Application stage" className="profile-stage-select" data-stage={stage} aria-busy={action.pending}>
        <SelectValue>{stageLabel(stage)}</SelectValue>
      </SelectTrigger>
      <SelectContent align="end" alignItemWithTrigger={false}>
        {stages.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
      </SelectContent>
    </Select>
    <FormError message={action.error || current.error || ""} />
    {current.error && <Button type="button" size="sm" variant="ghost" onClick={current.retry}>Retry stage</Button>}
  </div>;
}

export function NewApplication() {
  const jobs = useApi<JobSummary[]>("/api/jobs?status=open");
  const [jobId, setJobId] = useState("");
  const existing = useApi<ApplicationSummary[]>(jobId ? "/api/applications?jobId=" + jobId : null);
  return <div className="talent-content workflow-page"><h1>New application</h1><Card><CardContent className="workflow-form">
    {jobs.loading ? <p role="status">Loading open jobs…</p> : jobs.error ? <PageError message={jobs.error} retry={jobs.retry} /> : <Choice label="Job" value={jobId} onChange={setJobId} options={[{ value: "", label: "Select an open job" }, ...(jobs.data ?? []).map(job => ({ value: job.id, label: job.title }))]} />}
    {existing.loading ? <p role="status">Loading applications…</p> : existing.error ? <PageError message={existing.error} retry={existing.retry} /> : jobId && existing.data && <AddCandidate key={jobId} jobId={jobId} existing={existing.data} onCancel={() => setJobId("")} />}
  </CardContent></Card></div>;
}
