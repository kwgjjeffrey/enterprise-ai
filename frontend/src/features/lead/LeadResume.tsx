import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FormError } from '@/components/workflow';
import { send, useAction } from '@/lib/api';
import { ResumeEditor } from '../talent/ResumeEditor';
import { Resume } from '../talent/TalentDetail';
import type { Lead } from './api';

export function LeadResume({ lead, onSaved }: { lead: Lead; onSaved: (lead: Lead) => void }) {
  const [editing, setEditing] = useState(false);
  const [json, setJson] = useState(false);
  const [resume, setResume] = useState(lead.resume);
  const action = useAction();
  return <>
    <Card><CardHeader><div className="workflow-section-heading"><CardTitle><h2>Structured resume</h2></CardTitle><div className="workflow-actions">
      <Button type="button" size="sm" variant="outline" aria-pressed={json} onClick={() => setJson(value => !value)}>{json ? 'View resume' : 'View JSON'}</Button>
      <Button type="button" size="sm" onClick={() => { setResume(lead.resume); setEditing(true); }}>Edit resume</Button>
    </div></div></CardHeader><CardContent>
      {json ? <pre className="resume-json-preview" aria-label="Resume JSON">{JSON.stringify(lead.resume, null, 2)}</pre> : <>
        {lead.resume.skills.filter(Boolean).length > 0 && <p className="workflow-muted">{lead.resume.skills.filter(Boolean).join(' · ')}</p>}
        <Resume person={lead} />
      </>}
    </CardContent></Card>
    <Dialog open={editing} onOpenChange={(open: boolean) => { if (!action.pending) setEditing(open); }}>
      <DialogContent className="resume-dialog"><DialogHeader className=""><DialogTitle className="">Edit structured resume</DialogTitle></DialogHeader>
        <form className="workflow-form" onSubmit={event => { event.preventDefault(); void action.run(async () => {
          const saved = await send<Lead>('/api/leads/' + lead.id, 'PATCH', { field: 'resume', value: resume });
          onSaved(saved); setEditing(false);
        }); }}><ResumeEditor value={resume} onChange={setResume} /><FormError message={action.error} />
          <div className="workflow-actions"><Button type="submit" disabled={action.pending}>{action.pending ? 'Saving…' : 'Save resume'}</Button><Button type="button" variant="ghost" disabled={action.pending} onClick={() => setEditing(false)}>Cancel</Button></div>
        </form>
      </DialogContent>
    </Dialog>
  </>;
}
