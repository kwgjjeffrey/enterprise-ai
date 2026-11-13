import { useState } from 'react';
import type { TalentDetail } from './api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field, FormError } from '@/components/workflow';

export type StructuredResume = TalentDetail['resume'];
export const emptyResume = (): StructuredResume => ({ summary: '', skills: [], experience: [], education: [] });

function validResume(value: unknown): value is StructuredResume {
  if (!value || typeof value !== 'object') return false;
  const r = value as Record<string, unknown>;
  const strings = (value: unknown, keys: string[]) => value !== null && typeof value === 'object' && keys.every(key => typeof (value as Record<string, unknown>)[key] === 'string');
  return typeof r.summary === 'string' && Array.isArray(r.skills) && r.skills.every(s => typeof s === 'string')
    && Array.isArray(r.experience) && r.experience.every(e => strings(e, ['role', 'company', 'start', 'description']) && (e.end == null || typeof e.end === 'string'))
    && Array.isArray(r.education) && r.education.every(e => strings(e, ['school', 'degree', 'field']) && Number.isInteger(e.graduationYear));
}
const monthValue = (value: string | null) => value ? (/^\d{4}$/.test(value) ? value + '-01' : value.slice(0, 7)) : '';

export function ResumeEditor({ value, onChange }: { value: StructuredResume; onChange: (value: StructuredResume) => void }) {
  const [jsonMode, setJsonMode] = useState(false);
  const [raw, setRaw] = useState('');
  const [error, setError] = useState('');
  return <div className="workflow-form resume-editor">
    <div className="resume-editor-toolbar"><span className="workflow-muted">Complete resume</span><div className="workflow-actions" role="group" aria-label="Resume editor mode">
      <Button size="sm" type="button" variant={jsonMode ? 'ghost' : 'secondary'} disabled={Boolean(error)} aria-pressed={!jsonMode} onClick={() => setJsonMode(false)}>Form</Button>
      <Button size="sm" type="button" variant={jsonMode ? 'secondary' : 'ghost'} aria-pressed={jsonMode} disabled={jsonMode} onClick={() => { setRaw(JSON.stringify(value, null, 2)); setError(''); setJsonMode(true); }}>JSON</Button>
    </div></div>
    {jsonMode ? <><Field label="Resume JSON"><textarea spellCheck={false} className="resume-textarea resume-json" value={raw} onChange={e => {
      setRaw(e.target.value);
      try {
        const parsed: unknown = JSON.parse(e.target.value);
        if (!validResume(parsed)) throw new Error('Include summary, skills, experience and education with their section fields.');
        e.target.setCustomValidity(''); setError(''); onChange(parsed);
      } catch (err) { const message = err instanceof SyntaxError ? 'Enter valid JSON.' : (err as Error).message; setError(message); e.target.setCustomValidity(message); }
    }} /></Field><FormError message={error} /></> : <>
      <Field label="Summary"><textarea className="resume-textarea" placeholder="Background, strengths and career interests" value={value.summary} onChange={e => onChange({ ...value, summary: e.target.value })} /></Field>
      <Field label="Skills (one per line)"><textarea className="resume-textarea" value={value.skills.join('\n')} onChange={e => onChange({ ...value, skills: e.target.value.split('\n') })} /></Field>
      <div className="resume-section-heading"><h3>Experience <span>{value.experience.length}</span></h3><Button size="sm" type="button" variant="outline" onClick={() => onChange({ ...value, experience: [...value.experience, { role: '', company: '', start: '', end: null, description: '' }] })}>Add experience</Button></div>
      {!value.experience.length && <p className="resume-empty">Add work history, projects or other relevant experience.</p>}
      {value.experience.map((item, index) => {
        const update = (changes: Partial<typeof item>) => onChange({ ...value, experience: value.experience.map((entry, i) => i === index ? { ...entry, ...changes } : entry) });
        return <section key={index} className="workflow-form resume-entry">
          <div className="resume-section-heading"><h4>Experience {index + 1}</h4><Button size="sm" type="button" variant="ghost" onClick={() => onChange({ ...value, experience: value.experience.filter((_, i) => i !== index) })}>Remove experience</Button></div>
          <div className="resume-field-grid"><Field label="Role"><Input value={item.role} onChange={e => update({ role: e.target.value })} /></Field><Field label="Company"><Input value={item.company} onChange={e => update({ company: e.target.value })} /></Field>
            <Field label="Start month"><Input type="month" value={monthValue(item.start)} onChange={e => update({ start: e.target.value })} /></Field>
            <Field label="End month"><Input type="month" disabled={item.end === null} value={monthValue(item.end)} onChange={e => update({ end: e.target.value })} /></Field>
          </div>
          <label className="resume-current"><input type="checkbox" checked={item.end === null} onChange={e => update({ end: e.target.checked ? null : '' })} />I currently work here</label>
          <Field label="Description"><textarea className="resume-textarea" value={item.description} onChange={e => update({ description: e.target.value })} /></Field>
        </section>;
      })}
      <div className="resume-section-heading"><h3>Education <span>{value.education.length}</span></h3><Button size="sm" type="button" variant="outline" onClick={() => onChange({ ...value, education: [...value.education, { school: '', degree: '', field: '', graduationYear: new Date().getFullYear() }] })}>Add education</Button></div>
      {!value.education.length && <p className="resume-empty">Add education and qualifications.</p>}
      {value.education.map((item, index) => <section key={index} className="workflow-form resume-entry">
        <div className="resume-section-heading"><h4>Education {index + 1}</h4><Button size="sm" type="button" variant="ghost" onClick={() => onChange({ ...value, education: value.education.filter((_, i) => i !== index) })}>Remove education</Button></div>
        <div className="resume-field-grid">{(['school', 'degree', 'field', 'graduationYear'] as const).map(key => <Field key={key} label={key === 'graduationYear' ? 'Graduation year' : key[0].toUpperCase() + key.slice(1)}><Input type={key === 'graduationYear' ? 'number' : 'text'} min={0} max={9999} value={item[key]} onChange={e => onChange({ ...value, education: value.education.map((entry, i) => i === index ? { ...entry, [key]: key === 'graduationYear' ? Number(e.target.value) : e.target.value } : entry) })} /></Field>)}</div>
      </section>)}
    </>}
  </div>;
}
