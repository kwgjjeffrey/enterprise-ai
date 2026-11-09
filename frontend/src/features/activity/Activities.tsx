import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Choice, Field, FormError, formatDate, inputText, Status } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { PageError } from "../talent/shared";
import { activityKinds, arrangementStatuses, offerStatuses, optionLabel, recommendations, testStatuses, type Activity, type Arrangement } from "./api";

type Kind = Activity["kind"];
type Editor = { existing?: Activity; arrangement?: Arrangement };

export function Activities({ applicationId }: { applicationId: string }) {
  const path = "/api/applications/" + applicationId + "/activities";
  const activities = useApi<Activity[]>(path);
  const [editor, setEditor] = useState<Editor | null>(null);
  const items = activities.data ?? [];
  const feedback = new Map(items.filter((item) => item.kind === "interview").map((item) => [item.arrangementId, item]));

  return <Card>
    <CardHeader><div className="workflow-section-heading">
      <CardTitle><h2>Activities</h2></CardTitle>
      {!editor && !activities.error && <Button size="sm" variant="outline" onClick={() => setEditor({})}><Plus aria-hidden="true" /> Add activity</Button>}
    </div></CardHeader>
    <CardContent className="workflow-form">
      {editor && <ActivityForm key={editor.existing?.id ?? editor.arrangement?.id ?? "new"} path={path} {...editor}
        onCancel={() => setEditor(null)} onSaved={() => { setEditor(null); activities.retry(); }} />}
      {activities.loading ? <p role="status">Loading activities…</p> : activities.error ? <PageError message={activities.error} retry={activities.retry} />
        : items.length === 0 ? <p className="workflow-muted">No recruiting activities yet.</p>
        : <ol className="activity-list">{items.filter((item) => item.kind !== "interview").map((item) => {
          const evaluation = item.kind === "interview_arrangement" ? feedback.get(item.id) : undefined;
          return <li key={item.id}>
            <ActivityItem activity={item} onEdit={() => setEditor({ existing: item })}
              onFeedback={item.kind === "interview_arrangement" && item.status === "scheduled" ? () => setEditor({ arrangement: item }) : undefined} />
            {evaluation && <div className="activity-feedback"><ActivityItem activity={evaluation} onEdit={() => setEditor({ existing: evaluation })} /></div>}
          </li>;
        })}</ol>}
    </CardContent>
  </Card>;
}

function ActivityItem({ activity, onEdit, onFeedback }: { activity: Activity; onEdit: () => void; onFeedback?: () => void }) {
  const canEdit = activity.kind !== "interview_arrangement" || activity.status !== "completed";
  const summary = activitySummary(activity);
  return <article className="activity-item">
    <div className="workflow-section-heading">
      <div>
        <p className="activity-kind">{optionLabel(activityKinds, activity.kind)}</p>
        <h3>{activity.title}</h3>
      </div>
      <div className="workflow-actions">
        {onFeedback && <Button type="button" size="sm" onClick={onFeedback}>Record feedback</Button>}
        {canEdit && <Button type="button" size="sm" variant="ghost" onClick={onEdit} aria-label={`Edit ${activity.title}`}>Edit</Button>}
      </div>
    </div>
    <div className="activity-meta">
      {summary.status && <Status value={summary.status}>{summary.label}</Status>}
      {summary.info && <span>{summary.info}</span>}
    </div>
    {activity.kind === "offer" && activity.terms && <p className="workflow-prose">{activity.terms}</p>}
    {activity.notes && <p className="workflow-prose">{activity.notes}</p>}
    <time className="workflow-muted" dateTime={new Date(activity.createdAt).toISOString()}>Logged {formatDate(activity.createdAt)}</time>
  </article>;
}

function activitySummary(activity: Activity) {
  switch (activity.kind) {
    case "resume_evaluation": return { status: activity.outcome, label: optionLabel(recommendations, activity.outcome), info: activity.reviewer };
    case "test": return { status: activity.status, label: optionLabel(testStatuses, activity.status), info: activity.score === null ? "" : `Score ${activity.score}/100` };
    case "interview_arrangement": return { status: activity.status, label: activity.status === "completed" ? "Completed" : optionLabel(arrangementStatuses, activity.status),
      info: [formatDate(activity.scheduledAt), activity.interviewer, activity.location].filter(Boolean).join(" · ") };
    case "interview": return { status: activity.outcome, label: optionLabel(recommendations, activity.outcome), info: `${activity.interviewer} · ${formatDate(activity.occurredAt)}` };
    case "offer": return { status: activity.status, label: optionLabel(offerStatuses, activity.status), info: "" };
  }
}

function optionsFor(kind: Kind) {
  switch (kind) {
    case "test": return testStatuses;
    case "offer": return offerStatuses;
    case "interview_arrangement": return arrangementStatuses;
    default: return [{ value: "", label: "Select a recommendation" }, ...recommendations];
  }
}

function localDate(timestamp: number) {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function ActivityForm({ path, existing, arrangement, onCancel, onSaved }: Editor & {
  path: string; onCancel: () => void; onSaved: () => void;
}) {
  const [kind, setKind] = useState<Kind>(existing?.kind ?? (arrangement ? "interview" : "resume_evaluation"));
  const [selection, setSelection] = useState<string>(() => existing
    ? "status" in existing ? existing.status : existing.outcome
    : optionsFor(kind)[0].value);
  const action = useAction();
  const interviewer = existing && "interviewer" in existing ? existing.interviewer : arrangement?.interviewer;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const common = { kind, title: inputText(form, "title"), notes: inputText(form, "notes"), arrangementId: existing?.arrangementId ?? arrangement?.id ?? null };
    void action.run(async () => {
      const date = new Date(inputText(form, "time")).getTime();
      if ((kind === "interview" || kind === "interview_arrangement") && !Number.isFinite(date)) throw new Error("Enter a valid date and time.");
      let details;
      switch (kind) {
        case "resume_evaluation": details = { reviewer: inputText(form, "reviewer"), outcome: selection }; break;
        case "test": details = { status: selection, score: inputText(form, "score") === "" ? null : Number(inputText(form, "score")) }; break;
        case "interview_arrangement": details = { interviewer: inputText(form, "interviewer"), scheduledAt: date, location: inputText(form, "location"), status: selection }; break;
        case "interview": details = { interviewer: inputText(form, "interviewer"), occurredAt: date, outcome: selection }; break;
        case "offer": details = { status: selection, terms: inputText(form, "terms") }; break;
      }
      await send<Activity>(existing ? path + "/" + existing.id : path, existing ? "PUT" : "POST", { ...common, ...details });
      onSaved();
    });
  }
  return <form className="workflow-form workflow-inset" onSubmit={save}>
    {existing || arrangement ? <h3 className="font-semibold">{existing ? `Edit ${optionLabel(activityKinds, kind).toLowerCase()}` : "Record interview feedback"}</h3>
      : <Choice label="Activity type" value={kind} options={activityKinds} disabled={action.pending} onChange={(value) => {
        const next = value as Kind;
        setKind(next);
        setSelection(optionsFor(next)[0].value);
      }} />}
    <Field label="Activity title"><Input name="title" required maxLength={180} defaultValue={existing?.title ?? arrangement?.title} autoFocus={Boolean(existing || arrangement)} /></Field>
    <div className="workflow-fields" key={kind}>
      {kind === "resume_evaluation" && <Field label="Reviewer"><Input name="reviewer" required maxLength={120} defaultValue={existing?.kind === kind ? existing.reviewer : ""} /></Field>}
      {(kind === "interview" || kind === "interview_arrangement") && <>
        <Field label="Interviewer"><Input name="interviewer" required maxLength={120} defaultValue={interviewer} readOnly={Boolean(arrangement)} /></Field>
        <Field label={kind === "interview" ? "Interview time" : "Scheduled time"}><Input name="time" type="datetime-local" required
          defaultValue={localDate(existing?.kind === "interview" ? existing.occurredAt : existing?.kind === "interview_arrangement" ? existing.scheduledAt : arrangement?.scheduledAt ?? Date.now())} /></Field>
      </>}
      {kind === "interview_arrangement" && <Field label="Location or meeting link"><Input name="location" maxLength={500} defaultValue={existing?.kind === kind ? existing.location : ""} /></Field>}
      {kind === "test" && <Field label="Score (0–100)"><Input name="score" type="number" min={0} max={100} step={1} defaultValue={existing?.kind === kind ? existing.score ?? "" : ""} /></Field>}
      {(kind !== "interview_arrangement" || existing) && <Choice label={kind === "interview" || kind === "resume_evaluation" ? "Recommendation" : "Status"}
        value={selection} options={optionsFor(kind)} onChange={setSelection} disabled={action.pending} />}
    </div>
    {kind === "offer" && <Field label="Offer terms"><Textarea className="" name="terms" maxLength={12000} defaultValue={existing?.kind === kind ? existing.terms : ""} /></Field>}
    <Field label="Activity notes"><Textarea className="" name="notes" maxLength={12000} defaultValue={existing?.notes} /></Field>
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="submit" disabled={action.pending || !selection}>{action.pending ? "Saving…" : "Save activity"}</Button>
      <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}
