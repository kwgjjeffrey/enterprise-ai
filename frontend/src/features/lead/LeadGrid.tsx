import { useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { DataGrid, type Column, type SortColumn } from 'react-data-grid';
import 'react-data-grid/lib/styles.css';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { SemanticControl } from '@/components/semantic-control';
import { Button } from '@/components/ui/button';
import { FormError } from '@/components/workflow';
import { send, useAction, useApi } from '@/lib/api';
import { ResumeEditor, type StructuredResume } from '../talent/ResumeEditor';
import type { Lead, LeadSummary } from './api';
import { leadFields } from './schema';
import { leadResumePreview } from './display';
import { assertValue } from '@/lib/pages/contract';

const fields = Object.entries(leadFields).filter(([key]) => key !== 'resume').map(([key, field]) => [key as keyof LeadSummary, field.ui?.label ?? key] as const);
export function LeadGrid({ rows, refresh }: { rows: LeadSummary[]; refresh: (lead: Lead) => void }) {
  const { hash } = useLocation();
  const people=useApi<{id:string;displayName:string;email:string}[]>("/api/evaluators");
  const choices=(people.data??[]).map(p=>({value:p.id,label:p.displayName+" · "+p.email}));
  const [sort, setSort] = useState<readonly SortColumn[]>([]);
  const [editing, setEditing] = useState<{ id: string; name: string; resume: StructuredResume }>();
  const [message, setMessage] = useState('');
  const action = useAction();
  const resumeAction = useAction();
  const queue = useRef(Promise.resolve());
  const refreshRef = useRef(refresh);
  refreshRef.current = refresh;
  function save(id: string, changes: Partial<LeadSummary>) {
    setMessage('Saving…');
    queue.current = queue.current.then(async () => {
      // Each write updates only its cell, preserving edits from other people and agents.
      const [field, value] = Object.entries(changes)[0];
      const canonical=field==='ownerId'?value??null:value??'';
      assertValue(leadFields[field as keyof typeof leadFields], canonical);
      const saved = await send<Lead>('/api/leads/' + id, 'PATCH', { field, value:canonical });
      setMessage('Saved'); refreshRef.current(saved);
    }).catch(error => { setMessage(''); void action.run(async () => { throw error; }); });
  }
  const columns: Column<LeadSummary>[] = [
    { key: 'profile', name: '', width: 64, frozen: true, renderCell: ({ row }) => <Link to={'/recruitment/leads/' + row.id + hash} aria-label={'Open ' + row.name}>Open</Link> },
    ...fields.map(([key, name]) => ({ key, name, width: key === 'email' ? 230 : 180, frozen: key === 'name', renderCell: key==='ownerId'?({row}: {row:LeadSummary})=><span>{people.data?.find(p=>p.id===row.ownerId)?.displayName??"—"}</span>:undefined, renderEditCell: ({row,onRowChange}:Parameters<NonNullable<Column<LeadSummary>["renderEditCell"]>>[0])=><SemanticControl autoFocus field={leadFields[key as keyof typeof leadFields]} value={row[key]} choices={key==="ownerId"?choices:undefined} disabled={key==="ownerId"&&people.loading} change={value=>onRowChange({...row,[key]:value},key==="ownerId")}/>, sortable: true })),
    { key: 'resume', name: 'Structured resume', width: 250, renderCell: ({ row }) => <span>{leadResumePreview(row.resume)}</span> },
    { key: 'status', name: 'Status', width: 120, renderCell: ({ row }) => row.convertedTalentId ? 'Converted' : 'Open' }
  ];
  const sorted = sort.length ? [...rows].sort((a, b) => {
    const { columnKey, direction } = sort[0];
    return String(a[columnKey as keyof LeadSummary] ?? '').localeCompare(String(b[columnKey as keyof LeadSummary] ?? '')) * (direction === 'ASC' ? 1 : -1);
  }) : rows;
  return <>
    <div className="lead-grid-caption"><span>Double-click a cell or press Enter to edit. Tab to move · Esc to cancel.</span><span role="status">{message}</span></div>
    <FormError message={action.error} />
    <DataGrid className="rdg-light lead-grid" aria-label="Editable leads" columns={columns} rows={sorted} getRowKey={row => row.id} defaultColumnOptions={{ resizable: true }} sortColumns={sort} onSortColumnsChange={setSort}
      onRowsChange={(next, { indexes, column }) => indexes.forEach(index => save(next[index].id, { [column.key]: next[index][column.key as keyof LeadSummary] }))}
      onCellDoubleClick={({ row, column }) => { if (column.key === 'resume') setEditing({ id: row.id, name: row.name, resume: row.resume }); }}
      onCellKeyDown={({ row, column }, event) => { if (column?.key === 'resume' && event.key === 'Enter') { event.preventDefault(); setEditing({ id: row.id, name: row.name, resume: row.resume }); } }}
      onCellCopy={({ row, column }, event) => { const value = row[column.key as keyof LeadSummary]; event.clipboardData.setData('text/plain', typeof value === 'object' ? JSON.stringify(value) : String(value ?? '')); event.preventDefault(); }}
      onCellPaste={({ row, column }, event) => fields.some(([key]) => key === column.key) ? { ...row, [column.key]: event.clipboardData.getData('text/plain') } : row}
    />
    <Dialog open={Boolean(editing)} onOpenChange={(open: boolean) => { if (!open && !resumeAction.pending) setEditing(undefined); }}>
      <DialogContent className="resume-dialog"><DialogHeader className=""><DialogTitle className="">Structured resume · {editing?.name}</DialogTitle></DialogHeader>
        {editing && <form className="workflow-form" onSubmit={event => { event.preventDefault(); void resumeAction.run(async () => {
          const saved = await send<Lead>('/api/leads/' + editing.id, 'PATCH', { field: 'resume', value: editing.resume });
          refreshRef.current(saved); setEditing(undefined);
        }); }}>
          <ResumeEditor value={editing.resume} onChange={resume => setEditing({ ...editing, resume })} />
          <FormError message={resumeAction.error} /><div className="workflow-actions"><Button disabled={resumeAction.pending} type="submit">{resumeAction.pending ? 'Saving…' : 'Save resume'}</Button><Button type="button" variant="ghost" disabled={resumeAction.pending} onClick={() => setEditing(undefined)}>Cancel</Button></div>
        </form>}
      </DialogContent>
    </Dialog>
  </>;
}
