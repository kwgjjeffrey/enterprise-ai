import { SchemaForm } from "@/components/schema-fields";
import { usePageForm } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import { describePage } from "../chat/page-bridge";
import { leadPage } from "./schema";
import { talentPage } from "../talent/schema";
import { applicationPage } from "../application/schema";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Field, FormError, formatDate, inputText } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { PageError } from "../talent/shared";
import type { Lead, LeadNote, LeadSummary, TalentNote } from "./api";

function NoteItem({ body, author, timestamp, actions, source }: {
  body: string; author: string; timestamp: number; actions?: ReactNode; source?: ReactNode;
}) {
  return <li className="note-item">
    <div className="workflow-section-heading">
      <div className="workflow-actions workflow-muted">
        {author && <strong>{author}</strong>}
        <time dateTime={new Date(timestamp).toISOString()}>{formatDate(timestamp)}</time>
      </div>
      {actions}
    </div>
    <p className="workflow-prose">{body}</p>
    {source && <div className="workflow-muted">{source}</div>}
  </li>;
}

export function LeadNotes({ lead, refresh }: { lead: Lead; refresh: () => void }) {
  const location=useLocation(),go=useViewNavigation();
  const query=new URLSearchParams(location.search);
  const editing=query.get("panel")==="notes";
  const note=lead.notes.find(item=>item.id===query.get("noteId"));
  const writable=!lead.convertedTalentId;
  const form=usePageForm({page:leadPage,view:"notes",initial:note?{...note,noteId:note.id}:{},enabled:editing,
    error:!writable?"Converted Lead notes are locked. Add new notes on Talent.":query.get("noteId")&&!note?"Note not found on this Lead.":undefined,
    loaded:{notes:lead.notes,writable},actions:{save:async values=>{
      if(!writable)throw new Error("Converted Lead notes are locked. Add new notes on Talent.");
      const noteId=String(values.noteId??"");
      if(noteId&&!lead.notes.some(item=>item.id===noteId))throw new Error("Note not found on this Lead.");
      const saved=await send<LeadNote>("/api/leads/"+lead.id+"/notes"+(noteId?"/"+noteId:""),noteId?"PUT":"POST",{body:values.body,author:values.author});
      refresh();go(leadPage,"detail",{id:lead.id});return {id:saved.id};
    }}});
  return <Card><CardHeader><div className="workflow-section-heading"><CardTitle><h2>Notes</h2></CardTitle>
    {writable&&!editing&&<Button size="sm" variant="outline" onClick={()=>go(leadPage,"notes",{id:lead.id})}>Add note</Button>}
  </div></CardHeader><CardContent className="workflow-form">
    {!writable&&<p className="workflow-muted">These notes were copied to the Talent profile at conversion. Add new notes there.</p>}
    {writable&&editing&&<SchemaForm controller={form} label="Save note" onCancel={()=>go(leadPage,"detail",{id:lead.id})}/>}
    {lead.notes.length?<ul className="note-list">{lead.notes.map(note=><NoteItem key={note.id} body={note.body} author={note.author} timestamp={note.createdAt}
      actions={writable&&<Button size="sm" variant="ghost" onClick={()=>go(leadPage,"notes",{id:lead.id,noteId:note.id})}>Edit note</Button>}/>)}</ul>:<p className="workflow-muted">No notes yet.</p>}
  </CardContent></Card>;
}

export function TalentNotes({ talentId, applicationId, active = true }: { talentId: string; applicationId?: string; active?: boolean }) {
  const path = `/api/talent/${talentId}/notes`;
  const notes = useApi<TalentNote[]>(active ? path : null);
  const leads = useApi<LeadSummary[]>(active ? "/api/leads?talentId=" + talentId : null);

  const { hash } = useLocation();

  const form=usePageForm({page:applicationId?applicationPage:talentPage,view:"notes",enabled:active,
    ready:!notes.loading&&!leads.loading,error:notes.error||leads.error,
    loaded:{notes:notes.data??[],leads:leads.data??[]},
    actions:{save:async values=>{
      const saved=await send<TalentNote>(path,"POST",{body:values.body});
      notes.retry();form.change({body:""});return {id:saved.id};
    }},
  });
  return <Card>
    <CardContent className="workflow-form">
      <SchemaForm controller={form} label="Save note"/>
      {leads.error ? <PageError message={leads.error} retry={leads.retry} /> : leads.data?.length ? <section className="workflow-form">
        <h3 className="font-semibold">Related leads</h3>
        <ul className="workflow-history">{leads.data.map((lead) => <li key={lead.id}>
          <Link className="candidate-name" to={`/leads/${lead.id}${hash}`}>{lead.name}</Link>
          <span className="workflow-muted">{lead.source || "Lead"}</span>
        </li>)}</ul>
      </section> : null}
      {notes.loading ? <p role="status">Loading notes…</p> : notes.error ? <PageError message={notes.error} retry={notes.retry} />
        : notes.data?.length ? <ul className="note-list">{notes.data.map((note) => <NoteItem key={note.id} body={note.body} author={note.author}
          timestamp={note.sourceCreatedAt ?? note.createdAt} source={note.sourceLeadId && <Link className="candidate-name" to={`/leads/${note.sourceLeadId}${hash}`}>
            Copied from {leads.data?.find(({ id }) => id === note.sourceLeadId)?.name ?? "lead"}
          </Link>} />)}</ul> : <p className="workflow-muted">No notes yet.</p>}
    </CardContent>
  </Card>;
}
