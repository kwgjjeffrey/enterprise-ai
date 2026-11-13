import type { TalentDetail } from './api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/workflow';

export type StructuredResume = TalentDetail['resume'];
export const emptyResume = (): StructuredResume => ({ summary: '', skills: [], experience: [], education: [] });

export function ResumeEditor({ value, onChange }: { value: StructuredResume; onChange: (value: StructuredResume) => void }) {
  return <div className="workflow-form resume-editor">
    <Field label="Summary"><textarea className="resume-textarea" value={value.summary} onChange={e => onChange({ ...value, summary: e.target.value })} /></Field>
    <Field label="Skills (one per line)"><textarea className="resume-textarea" value={value.skills.join('\n')} onChange={e => onChange({ ...value, skills: e.target.value.split('\n') })} /></Field>
    <h3>Experience</h3>
    {value.experience.map((item, index) => <section key={index} className="workflow-form workflow-inset">
      <div className="workflow-fields">{(['role', 'company', 'start', 'end'] as const).map(key => <Field key={key} label={key === 'end' ? 'End (blank for current)' : key[0].toUpperCase() + key.slice(1)}><Input value={item[key] ?? ''} onChange={e => onChange({ ...value, experience: value.experience.map((entry, i) => i === index ? { ...entry, [key]: e.target.value || (key === 'end' ? null : '') } : entry) })} /></Field>)}</div>
      <Field label="Description"><textarea className="resume-textarea" value={item.description} onChange={e => onChange({ ...value, experience: value.experience.map((entry, i) => i === index ? { ...entry, description: e.target.value } : entry) })} /></Field>
      <Button type="button" variant="ghost" onClick={() => onChange({ ...value, experience: value.experience.filter((_, i) => i !== index) })}>Remove experience</Button>
    </section>)}
    <Button type="button" variant="outline" onClick={() => onChange({ ...value, experience: [...value.experience, { role: '', company: '', start: '', end: null, description: '' }] })}>Add experience</Button>
    <h3>Education</h3>
    {value.education.map((item, index) => <section key={index} className="workflow-form workflow-inset">
      <div className="workflow-fields">{(['school', 'degree', 'field', 'graduationYear'] as const).map(key => <Field key={key} label={key === 'graduationYear' ? 'Graduation year' : key[0].toUpperCase() + key.slice(1)}><Input type={key === 'graduationYear' ? 'number' : 'text'} min={0} max={9999} value={item[key]} onChange={e => onChange({ ...value, education: value.education.map((entry, i) => i === index ? { ...entry, [key]: key === 'graduationYear' ? Number(e.target.value) : e.target.value } : entry) })} /></Field>)}</div>
      <Button type="button" variant="ghost" onClick={() => onChange({ ...value, education: value.education.filter((_, i) => i !== index) })}>Remove education</Button>
    </section>)}
    <Button type="button" variant="outline" onClick={() => onChange({ ...value, education: [...value.education, { school: '', degree: '', field: '', graduationYear: new Date().getFullYear() }] })}>Add education</Button>
  </div>;
}
