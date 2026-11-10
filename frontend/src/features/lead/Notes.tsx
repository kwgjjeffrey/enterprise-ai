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

function NoteForm({ path, note, onCancel, onSaved }: { path: string; note?: LeadNote; onCancel: () => void; onSaved: () => void }) {
  const action = useAction();
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void action.run(async () => {
      await send(path + (note ? "/" + note.id : ""), note ? "PUT" : "POST", { author: inputText(form, "author"), body: inputText(form, "body") });
      onSaved();
    });
  }
  return <form className="workflow-form workflow-inset" onSubmit={save}>
    <Field label="Note"><Textarea className="" name="body" required maxLength={12000} defaultValue={note?.body} autoFocus /></Field>
    <Field label="Author (optional)"><Input name="author" maxLength={120} defaultValue={note?.author} /></Field>
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="submit" disabled={action.pending}>{action.pending ? "Saving…" : "Save note"}</Button>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={action.pending}>Cancel</Button>
    </div>
  </form>;
}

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
  const [editor, setEditor] = useState<"new" | LeadNote | null>(null);
  const writable = !lead.convertedTalentId;
  return <Card>
    <CardHeader><div className="workflow-section-heading">
      <CardTitle><h2>Notes</h2></CardTitle>
      {writable && !editor && <Button size="sm" variant="outline" onClick={() => setEditor("new")}>Add note</Button>}
    </div></CardHeader>
    <CardContent className="workflow-form">
      {!writable && <p className="workflow-muted">These notes were copied to the Talent profile at conversion. Add new notes there.</p>}
      {writable && editor && <NoteForm key={editor === "new" ? "new" : editor.id} path={`/api/leads/${lead.id}/notes`}
        note={editor === "new" ? undefined : editor} onCancel={() => setEditor(null)} onSaved={() => { setEditor(null); refresh(); }} />}
      {lead.notes.length ? <ul className="note-list">{lead.notes.map((note) => <NoteItem key={note.id} body={note.body} author={note.author} timestamp={note.createdAt}
        actions={writable && <Button size="sm" variant="ghost" onClick={() => setEditor(note)}>Edit note</Button>} />)}</ul>
        : <p className="workflow-muted">No notes yet.</p>}
    </CardContent>
  </Card>;
}

export function TalentNotes({ talentId }: { talentId: string }) {
  const path = `/api/talent/${talentId}/notes`;
  const notes = useApi<TalentNote[]>(path);
  const leads = useApi<LeadSummary[]>("/api/leads?talentId=" + talentId);
  const [draft, setDraft] = useState("");
  const action = useAction();
  const { hash } = useLocation();

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    void action.run(async () => {
      await send<TalentNote>(path, "POST", { body });
      setDraft("");
      notes.retry();
    });
  }
  return <Card>
    <CardContent className="workflow-form">
      <form onSubmit={save} className="workflow-form">
        <Textarea className="" aria-label="Note" placeholder="Record a conversation or follow-up…"
          maxLength={12000} value={draft} disabled={action.pending}
          onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => setDraft(event.target.value)} />
        <FormError message={action.error} />
        <Button type="submit" size="sm" className="justify-self-end" disabled={action.pending || !draft.trim()}>
          {action.pending ? "Saving…" : "Save note"}
        </Button>
      </form>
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
