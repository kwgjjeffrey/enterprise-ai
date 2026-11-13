import { useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Choice, Field, FormError, WorkflowHeader, inputText } from '@/components/workflow';
import { send, useAction, useApi } from '@/lib/api';
import { PageError } from './shared';
import type { TalentDetail } from './api';
import { availabilityLabel } from './schema';
import type { JobSummary } from '../job/api';
import { emptyResume, ResumeEditor } from './ResumeEditor';

export function EditTalent() {
  const { id } = useParams();
  const profile = useApi<TalentDetail>(id ? '/api/talent/' + id : null);
  return <div className="talent-content workflow-page"><WorkflowHeader title={id ? 'Edit Talent' : 'New Talent'} />
    {profile.loading ? <p role="status">Loading Talent…</p> : profile.error ? <PageError message={profile.error} retry={profile.retry} /> : <TalentForm key={id ?? 'new'} person={profile.data} />}
  </div>;
}
function TalentForm({ person }: { person?: TalentDetail }) {
  const [resume, setResume] = useState(person?.resume ?? emptyResume());
  const [availability, setAvailability] = useState(person?.availability ?? 'open');
  const [jobId, setJobId] = useState('');
  const jobs = useApi<JobSummary[]>(person ? null : '/api/jobs?status=open');
  const action = useAction();
  const navigate = useNavigate();
  const { hash } = useLocation();
  return <Card><CardContent><form className="workflow-form" onSubmit={event => {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    void action.run(async () => {
      const result = await send<TalentDetail>(person ? '/api/talent/' + person.id : '/api/talent', person ? 'PUT' : 'POST', {
        name: inputText(form, 'name'), phoneE164: inputText(form, 'phoneE164'), email: inputText(form, 'email'),
        headline: inputText(form, 'headline'), company: inputText(form, 'company'), location: inputText(form, 'location'),
        experienceYears: Number(inputText(form, 'experienceYears')), tags: inputText(form, 'tags').split(',').map(s => s.trim()).filter(Boolean), availability, resume, jobId: jobId || null
      }); navigate('/talent/' + result.id + hash, { replace: true });
    });
  }}>
    <h2 className="form-section-title">Profile</h2>
    <div className="workflow-fields">{(['name', 'phoneE164', 'email', 'headline', 'company', 'location'] as const).map(key => <Field key={key} label={{ name: 'Name', phoneE164: 'Phone', email: 'Email', headline: 'Role', company: 'Company', location: 'Location' }[key]}><Input name={key} defaultValue={person?.[key] ?? ''} required={key === 'name' || key === 'phoneE164'} type={key === 'email' ? 'email' : key === 'phoneE164' ? 'tel' : 'text'} maxLength={key === 'email' ? 320 : key === 'location' ? 120 : 180} /></Field>)}
      <Field label="Years of experience"><Input name="experienceYears" type="number" min={0} max={60} defaultValue={person?.experienceYears ?? 0} /></Field>
      <Choice label="Availability" value={availability} options={Object.entries(availabilityLabel).map(([value, label]) => ({ value, label }))} onChange={value => setAvailability(value as typeof availability)} />
      <Field label="Tags (comma separated)"><Input name="tags" defaultValue={person?.tags.join(', ')} /></Field>
    </div>
    {!person && <section className="talent-job-section"><h2 className="form-section-title">Add to a Job</h2><p className="workflow-muted">Choose an open job to create an application with this Talent.</p>
      {jobs.loading ? <p role="status">Loading open jobs…</p> : jobs.error ? <PageError message={jobs.error} retry={jobs.retry} /> : <Choice label="Job (optional)" value={jobId} onChange={setJobId} options={[{ value: '', label: 'Talent pool only' }, ...(jobs.data ?? []).map(job => ({ value: job.id, label: [job.title, job.department].filter(Boolean).join(' · ') }))]} />}
    </section>}
    <h2 className="form-section-title">Structured resume</h2><ResumeEditor value={resume} onChange={setResume} /><FormError message={action.error} /><Button type="submit" disabled={action.pending}>{action.pending ? 'Saving…' : person ? 'Save changes' : 'Create Talent'}</Button>
  </form></CardContent></Card>;
}
