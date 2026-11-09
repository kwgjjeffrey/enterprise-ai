import { useState, type FormEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Choice, DirectoryFilters, Field, FormError, formatDate, inputText, Status, WorkflowHeader, WorkflowLink } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { availabilityLabel } from "../talent/page-contract";
import { PageError } from "../talent/shared";
import { leadStatuses, type Lead, type LeadSummary } from "./api";
import { LeadNotes } from "./Notes";

export function LeadList() {
  const { search, hash } = useLocation();
  const leads = useApi<LeadSummary[]>("/api/leads" + search);
  return <div className="talent-content workflow-page">
    <WorkflowHeader title="Leads" actions={<WorkflowLink to="/leads/new"><Plus aria-hidden="true" /> New lead</WorkflowLink>} />
    <Card className="workflow-directory">
      <DirectoryFilters searchLabel="Search leads" filterLabel="Status" options={leadStatuses} />
      {leads.loading ? <p className="workflow-message" role="status">Loading leads…</p>
        : leads.error ? <PageError message={leads.error} retry={leads.retry} />
        : leads.data?.length ? <Table aria-label="Leads" className="workflow-table">
          <TableHeader><TableRow><TableHead>Lead</TableHead><TableHead>Source</TableHead><TableHead>Status</TableHead></TableRow></TableHeader>
          <TableBody>{leads.data.map((lead) => <TableRow key={lead.id}>
            <TableCell><Link className="candidate-name" to={"/leads/" + lead.id + hash}>{lead.name}</Link>
              {(lead.headline || lead.company) && <p>{[lead.headline, lead.company].filter(Boolean).join(" · ")}</p>}</TableCell>
            <TableCell>{lead.source || "—"}</TableCell>
            <TableCell><LeadStatus lead={lead} /></TableCell>
          </TableRow>)}</TableBody>
        </Table> : <p className="workflow-message">No leads found.</p>}
    </Card>
  </div>;
}

function LeadStatus({ lead }: { lead: LeadSummary }) {
  return lead.convertedTalentId ? <Status value="converted">Converted</Status> : <Status value="open">Open</Status>;
}

export function LeadDetail() {
  const { id } = useParams();
  const lead = useApi<Lead>("/api/leads/" + id);
  return <div className="talent-content workflow-page">
    <WorkflowLink to="/leads" back>Back to leads</WorkflowLink>
    {lead.loading ? <p role="status">Loading lead…</p>
      : lead.error ? <PageError message={lead.error} retry={lead.retry} />
      : lead.data && <LeadProfile key={lead.data.id} lead={lead.data} refresh={lead.retry} />}
  </div>;
}

function LeadProfile({ lead, refresh }: { lead: Lead; refresh: () => void }) {
  const [converting, setConverting] = useState(false);
  return <>
    <WorkflowHeader title={lead.name} description={[lead.headline, lead.company, lead.location].filter(Boolean).join(" · ")}
      actions={<><LeadStatus lead={lead} /><WorkflowLink to={`/leads/${lead.id}/edit`}>Edit lead</WorkflowLink></>} />
    <Card>
      <CardHeader><CardTitle><h2>Lead details</h2></CardTitle></CardHeader>
      <CardContent className="workflow-form">
        <dl className="workflow-fields lead-facts">
          <div><dt>Source</dt><dd>{lead.source || "—"}</dd></div>
          <div><dt>Email</dt><dd>{lead.email ? <a href={"mailto:" + lead.email}>{lead.email}</a> : "—"}</dd></div>
          <div><dt>Phone</dt><dd>{lead.phoneE164 ? <a href={"tel:" + lead.phoneE164}>{lead.phoneE164}</a> : "No phone on file"}</dd></div>
        </dl>
        {lead.convertedTalentId ? <div className="workflow-actions">
          <WorkflowLink to={`/talent/${lead.convertedTalentId}`}>View Talent profile</WorkflowLink>
          {lead.convertedAt !== null && <span className="workflow-muted">Converted {formatDate(lead.convertedAt)}</span>}
        </div> : converting ? <ConvertLead lead={lead} onCancel={() => setConverting(false)} />
          : <div className="workflow-actions"><Button type="button" onClick={() => setConverting(true)}>Convert to Talent</Button></div>}
      </CardContent>
    </Card>
    <LeadNotes lead={lead} refresh={refresh} />
  </>;
}

const availabilityOptions = Object.entries(availabilityLabel).map(([value, label]) => ({ value, label }));

function ConvertLead({ lead, onCancel }: { lead: Lead; onCancel: () => void }) {
  const [availability, setAvailability] = useState("in_conversation");
  const action = useAction();
  const navigate = useNavigate();
  const { hash } = useLocation();
  return <form className="workflow-form workflow-inset" onSubmit={(event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const result = await send<{ talentId: string }>(`/api/leads/${lead.id}/convert`, "POST", {
        phoneE164: inputText(form, "phone"), experienceYears: Number(inputText(form, "experienceYears")), availability,
      });
      navigate(`/talent/${result.talentId}${hash}`);
    });
  }}>
    <p className="workflow-muted">The phone number identifies the Talent profile. If it already exists, the lead links to that profile. Its notes are copied and locked on the lead.</p>
    <div className="workflow-fields">
      <Field label="Phone for Talent"><Input type="tel" name="phone" placeholder="+12025550123" maxLength={50} required defaultValue={lead.phoneE164 ?? ""} /></Field>
      <Field label="Years of experience"><Input type="number" name="experienceYears" min={0} max={60} step={1} defaultValue={0} /></Field>
      <Choice label="Availability" value={availability} options={availabilityOptions} onChange={setAvailability} />
    </div>
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="submit" disabled={action.pending}>{action.pending ? "Converting…" : "Convert lead"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={action.pending}>Cancel</Button>
    </div>
  </form>;
}

export function EditLead() {
  const { id } = useParams();
  const lead = useApi<Lead>(id ? "/api/leads/" + id : null);
  return <div className="talent-content workflow-page">
    <WorkflowLink to={id ? "/leads/" + id : "/leads"} back>{id ? "Back to lead" : "Back to leads"}</WorkflowLink>
    <WorkflowHeader title={id ? "Edit lead" : "New lead"} />
    {lead.loading ? <p role="status">Loading lead…</p> : lead.error ? <PageError message={lead.error} retry={lead.retry} /> : <LeadForm key={id ?? "new"} lead={lead.data} />}
  </div>;
}

function LeadForm({ lead }: { lead?: Lead }) {
  const action = useAction();
  const navigate = useNavigate();
  const { hash } = useLocation();
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const result = await send<Lead>(lead ? `/api/leads/${lead.id}` : "/api/leads", lead ? "PUT" : "POST", {
        name: inputText(form, "name"), email: inputText(form, "email"), phoneE164: inputText(form, "phone"),
        headline: inputText(form, "headline"), company: inputText(form, "company"),
        location: inputText(form, "location"), source: inputText(form, "source"),
      });
      navigate(`/leads/${result.id}${hash}`, { replace: true });
    });
  }
  return <Card><CardContent>
    <form className="workflow-form" onSubmit={save}>
      <Field label="Name"><Input name="name" required maxLength={180} defaultValue={lead?.name} /></Field>
      <div className="workflow-fields">
        <Field label="Email"><Input type="email" name="email" maxLength={320} defaultValue={lead?.email} /></Field>
        <Field label="Phone (optional)"><Input type="tel" name="phone" maxLength={50} placeholder="+12025550123" defaultValue={lead?.phoneE164 ?? ""} /></Field>
        <Field label="Role"><Input name="headline" maxLength={180} defaultValue={lead?.headline} /></Field>
        <Field label="Company"><Input name="company" maxLength={180} defaultValue={lead?.company} /></Field>
        <Field label="Location"><Input name="location" maxLength={120} defaultValue={lead?.location} /></Field>
        <Field label="Source"><Input name="source" maxLength={180} defaultValue={lead?.source} /></Field>
      </div>
      <FormError message={action.error} />
      <div className="workflow-actions"><Button type="submit" disabled={action.pending}>{action.pending ? "Saving…" : lead ? "Save changes" : "Create lead"}</Button></div>
    </form>
  </CardContent></Card>;
}
