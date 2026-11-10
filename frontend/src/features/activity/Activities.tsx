import { useId, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { Field, FormError, formatDate, inputText, Status } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { PageError } from "../talent/shared";
import { activityKinds, type ActivityTab, arrangementStatuses, offerStatuses, optionLabel, recommendations, testStatuses, type Activity, type Arrangement } from "./api";

type ActivityKind = Activity["kind"];
type Editor = { kind: ActivityKind; existing?: Activity; arrangement?: Arrangement };
const addLabels: Record<ActivityKind, string> = {
  resume_evaluation: "Add evaluation",
  test: "Add test result",
  interview_arrangement: "Schedule interview",
  interview: "Record feedback",
  offer: "Add offer",
};

export function Activities({ applicationId, tab }: { applicationId: string; tab: ActivityTab }) {
  const path = `/api/applications/${applicationId}/activities`;
  const activities = useApi<Activity[]>(path);
  const [editor, setEditor] = useState<Editor | null>(null);
  const action = useAction();
  const items = activities.data ?? [];
  const feedbackByArrangement = new Map(items.filter((item) => item.kind === "interview").map((item) => [item.arrangementId, item]));
  const visible = items.filter((item) => item.kind === (tab === "interview" ? "interview_arrangement" : tab));

  function cancelInterview(item: Arrangement) {
    void action.run(async () => {
      await send<Activity>(`${path}/${item.id}`, "PUT", { ...item, status: "cancelled" });
      activities.retry();
    });
  }

  return <Card><CardContent className="activity-panel">
    {editor ? <ActivityForm key={editor.existing?.id ?? editor.arrangement?.id ?? editor.kind} path={path} {...editor}
      onCancel={() => setEditor(null)} onSaved={() => { setEditor(null); activities.retry(); }} />
      : !activities.loading && !activities.error && <div className="workflow-actions">
        {tab === "interview" ? <>
          <Button size="sm" onClick={() => setEditor({ kind: "interview_arrangement" })}><Plus aria-hidden="true" />Schedule interview</Button>
          <Button size="sm" variant="outline" onClick={() => setEditor({ kind: "interview" })}>Record feedback directly</Button>
        </> : <Button size="sm" onClick={() => setEditor({ kind: tab })}><Plus aria-hidden="true" />{addLabels[tab]}</Button>}
      </div>}
    <FormError message={action.error} />
    {activities.loading ? <p role="status">Loading…</p> : activities.error ? <PageError message={activities.error} retry={activities.retry} />
      : visible.length ? <ol className="activity-list">{visible.map((item) => {
        const isArrangement = item.kind === "interview_arrangement";
        const feedback = isArrangement ? feedbackByArrangement.get(item.id) : undefined;
        return <li key={item.id}>
          <ActivityItem activity={item} actions={<>
            {isArrangement && item.status === "scheduled" && <>
              <Button size="sm" variant="outline" onClick={() => setEditor({ kind: "interview", arrangement: item })}>Record feedback</Button>
              <Button size="sm" variant="ghost" disabled={action.pending} onClick={() => cancelInterview(item)}>Cancel interview</Button>
            </>}
            {(!isArrangement || item.status !== "completed") && <Button size="sm" variant="ghost"
              onClick={() => setEditor({ kind: item.kind, existing: item })}
              aria-label={`Edit ${item.title}`}>{isArrangement && item.status === "cancelled" ? "Reschedule" : "Edit"}</Button>}
          </>} />
          {feedback && <div className="interview-feedback">
            <ActivityItem activity={feedback} actions={<Button size="sm" variant="ghost"
              onClick={() => setEditor({ kind: "interview", existing: feedback })}>Edit feedback</Button>} />
          </div>}
        </li>;
      })}</ol> : <p className="workflow-muted">No records yet.</p>}
  </CardContent></Card>;
}

function ActivityItem({ activity, actions }: { activity: Activity; actions: React.ReactNode }) {
  const summary = activitySummary(activity);
  return <article className="activity-item">
    <div className="workflow-section-heading">
      <div className="activity-meta">
        {activity.kind === "interview" ? <h3>Feedback</h3>
          : !activityKinds.some(({ label }) => label === activity.title) && <h3>{activity.title}</h3>}
        <Status value={summary.status}>{summary.label}</Status>
        {summary.info && <span>{summary.info}</span>}
      </div>
      <div className="workflow-actions">{actions}</div>
    </div>
    {activity.kind === "offer" && activity.terms && <p className="workflow-prose">{activity.terms}</p>}
    {activity.notes && <p className="workflow-prose">{activity.notes}</p>}
    <time className="workflow-muted" dateTime={new Date(activity.createdAt).toISOString()}>{formatDate(activity.createdAt)}</time>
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

function localDate(timestamp: number) {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function defaultSelection(kind: ActivityKind, existing?: Activity) {
  if (existing) return "status" in existing ? existing.status : existing.outcome;
  if (kind === "test") return "pending";
  if (kind === "offer") return "draft";
  return "";
}

function ActivityForm({ kind, path, existing, arrangement, onCancel, onSaved }: Editor & {
  path: string; onCancel: () => void; onSaved: () => void;
}) {
  const [selection, setSelection] = useState<string>(() => defaultSelection(kind, existing));
  const action = useAction();
  const evaluating = kind === "resume_evaluation" || kind === "interview";
  const recordingInterview = kind === "interview" && !existing;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const common = {
      kind,
      title: existing?.title ?? optionLabel(activityKinds, kind),
      notes: evaluating ? inputText(form, "notes") : existing?.notes ?? "",
      arrangementId: existing?.arrangementId ?? arrangement?.id ?? null,
    };
    void action.run(async () => {
      let details;
      switch (kind) {
        case "resume_evaluation":
          details = { reviewer: existing?.kind === kind ? existing.reviewer : "", outcome: selection };
          break;
        case "test": {
          const score = inputText(form, "score");
          details = { status: selection, score: score === "" ? null : Number(score) };
          break;
        }
        case "interview_arrangement": {
          const scheduledAt = new Date(inputText(form, "time")).getTime();
          if (!Number.isFinite(scheduledAt)) throw new Error("Enter a valid date and time.");
          details = { interviewer: inputText(form, "interviewer"), scheduledAt, location: inputText(form, "location"), status: "scheduled" };
          break;
        }
        case "interview":
          details = {
            interviewer: existing?.kind === kind ? existing.interviewer : arrangement?.interviewer ?? inputText(form, "interviewer"),
            occurredAt: existing?.kind === kind ? existing.occurredAt : arrangement?.scheduledAt ?? Date.now(),
            outcome: selection,
          };
          break;
        case "offer":
          details = { status: selection, terms: inputText(form, "terms") };
          break;
      }
      await send<Activity>(existing ? `${path}/${existing.id}` : path, existing ? "PUT" : "POST", { ...common, ...details });
      onSaved();
    });
  }

  return <form className="workflow-form workflow-inset" onSubmit={save}>
    {kind === "interview" && <h3 className="font-semibold">{existing ? "Edit feedback" : "Record feedback"}</h3>}
    {recordingInterview && arrangement && <p className="workflow-muted">{arrangement.interviewer} · {formatDate(arrangement.scheduledAt)}</p>}
    {kind === "interview_arrangement" && <>
      <div className="workflow-fields">
        <Field label="Interviewer"><Input name="interviewer" required maxLength={120} defaultValue={existing?.kind === kind ? existing.interviewer : ""} /></Field>
        <Field label="Scheduled time"><Input name="time" type="datetime-local" required defaultValue={existing?.kind === kind ? localDate(existing.scheduledAt) : ""} /></Field>
      </div>
      <Field label="Location or meeting link"><Input name="location" maxLength={500} defaultValue={existing?.kind === kind ? existing.location : ""} /></Field>
    </>}
    {recordingInterview && !arrangement && <Field label="Interviewer"><Input name="interviewer" required maxLength={120} /></Field>}
    {evaluating && <>
      <PillChoice label="Recommendation" value={selection} options={recommendations} onChange={setSelection} />
      <Field label={kind === "interview" ? "Feedback" : "Evaluation"}><Textarea className="" name="notes" maxLength={12000} defaultValue={existing?.notes} /></Field>
    </>}
    {kind === "test" && <div className="workflow-fields">
      <PillChoice label="Result" value={selection} options={testStatuses} onChange={setSelection} />
      <Field label="Score (optional)"><Input name="score" type="number" min={0} max={100} step={1} defaultValue={existing?.kind === kind ? existing.score ?? "" : ""} /></Field>
    </div>}
    {kind === "offer" && <>
      <PillChoice label="Status" value={selection} options={offerStatuses} onChange={setSelection} />
      <Field label="Offer terms"><Textarea className="" name="terms" maxLength={12000} defaultValue={existing?.kind === kind ? existing.terms : ""} /></Field>
    </>}
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="submit" disabled={action.pending || (evaluating && !selection)}>{action.pending ? "Saving…" : "Save"}</Button>
      <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}

function PillChoice({ label, value, options, onChange }: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return <div className="workflow-field">
    <span id={id}>{label}</span>
    <RadioGroup className="activity-options" aria-labelledby={id} value={value} onValueChange={onChange}>
      {options.map((option) => <RadioGroupItem key={option.value} value={option.value}>{option.label}</RadioGroupItem>)}
    </RadioGroup>
  </div>;
}
