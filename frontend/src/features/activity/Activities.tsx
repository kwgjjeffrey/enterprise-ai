import { useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Choice, Field, FormError, formatDate, inputText, Status } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { PageError } from "../talent/shared";
import { activityKinds, arrangementStatuses, offerStatuses, optionLabel, recommendations, testStatuses, type Activity, type Arrangement } from "./api";

export type ActivityKind = Activity["kind"];
type Editor = { existing?: Activity; arrangement?: Arrangement };
const recommendationOptions = [{ value: "", label: "Select a recommendation" }, ...recommendations];
const addLabels: Record<ActivityKind, string> = {
  resume_evaluation: "Add evaluation",
  test: "Add test result",
  interview_arrangement: "Schedule interview",
  interview: "Record feedback",
  offer: "Add offer",
};

export function Activities({ applicationId, kind, arrangementId, onNavigate }: {
  applicationId: string;
  kind: ActivityKind;
  arrangementId?: string;
  onNavigate: (kind: ActivityKind, arrangementId?: string) => void;
}) {
  const path = `/api/applications/${applicationId}/activities`;
  const activities = useApi<Activity[]>(path);
  const [editor, setEditor] = useState<Editor | null>(null);
  const action = useAction();
  const items = activities.data ?? [];
  const arrangements = items.filter((item) => item.kind === "interview_arrangement");
  const scheduled = arrangements.filter((item) => item.status === "scheduled");
  const feedbackByArrangement = new Map(items.filter((item) => item.kind === "interview").map((item) => [item.arrangementId, item]));
  const requested = scheduled.find((item) => item.id === arrangementId);
  const form = editor ?? (requested ? { arrangement: requested } : null);
  const visible = items.filter((item) => item.kind === kind);

  function closeForm() {
    setEditor(null);
    if (arrangementId) onNavigate(kind);
  }

  function cancelInterview(item: Arrangement) {
    void action.run(async () => {
      await send<Activity>(`${path}/${item.id}`, "PUT", { ...item, status: "cancelled" });
      activities.retry();
    });
  }

  return <Card><CardContent className="activity-panel">
    {form ? <ActivityForm key={form.existing?.id ?? form.arrangement?.id ?? "new"} kind={kind} path={path} {...form} scheduled={scheduled}
      onCancel={closeForm} onSaved={() => { closeForm(); activities.retry(); }} />
      : !activities.loading && !activities.error && <div className="workflow-actions">
        <Button size="sm" onClick={() => setEditor({})}><Plus aria-hidden="true" />{addLabels[kind]}</Button>
      </div>}
    <FormError message={action.error} />
    {activities.loading ? <p role="status">Loading…</p> : activities.error ? <PageError message={activities.error} retry={activities.retry} />
      : visible.length ? <ol className="activity-list">{visible.map((item) => {
        const linked = item.kind === "interview" ? arrangements.find((arrangement) => arrangement.id === item.arrangementId) : undefined;
        const canEdit = item.kind !== "interview_arrangement" || item.status !== "completed";
        return <li key={item.id}>
          <ActivityItem activity={item} linked={linked} actions={<>
            {item.kind === "interview_arrangement" && item.status === "scheduled" && <>
              <Button size="sm" variant="outline" onClick={() => onNavigate("interview", item.id)}>Record feedback</Button>
              <Button size="sm" variant="ghost" disabled={action.pending} onClick={() => cancelInterview(item)}>Cancel interview</Button>
            </>}
            {item.kind === "interview_arrangement" && feedbackByArrangement.has(item.id) &&
              <Button size="sm" variant="ghost" onClick={() => onNavigate("interview")}>View feedback</Button>}
            {linked && <Button size="sm" variant="ghost" onClick={() => onNavigate("interview_arrangement")}>View arrangement</Button>}
            {canEdit && <Button size="sm" variant="ghost" onClick={() => setEditor({ existing: item })}
              aria-label={`Edit ${item.title}`}>{item.kind === "interview_arrangement" && item.status === "cancelled" ? "Reschedule" : "Edit"}</Button>}
          </>} />
        </li>;
      })}</ol> : <p className="workflow-muted">No records yet.</p>}
  </CardContent></Card>;
}

function ActivityItem({ activity, linked, actions }: { activity: Activity; linked?: Arrangement; actions: React.ReactNode }) {
  const summary = activitySummary(activity);
  return <article className="activity-item">
    <div className="workflow-section-heading">
      <div className="activity-meta">
        {!activityKinds.some(({ label }) => label === activity.title) && <h3>{activity.title}</h3>}
        <Status value={summary.status}>{summary.label}</Status>
        {summary.info && <span>{summary.info}</span>}
      </div>
      <div className="workflow-actions">{actions}</div>
    </div>
    {linked && linked.title !== activity.title && !activityKinds.some(({ label }) => label === linked.title) &&
      <p className="workflow-muted">{linked.title}</p>}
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

function ActivityForm({ kind, path, existing, arrangement, scheduled, onCancel, onSaved }: Editor & {
  kind: ActivityKind; path: string; scheduled: Arrangement[]; onCancel: () => void; onSaved: () => void;
}) {
  const [selection, setSelection] = useState<string>(() => defaultSelection(kind, existing));
  const [linkId, setLinkId] = useState("");
  const action = useAction();
  const linked = arrangement ?? scheduled.find((item) => item.id === linkId);
  const evaluating = kind === "resume_evaluation" || kind === "interview";
  const recordingInterview = kind === "interview" && !existing;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const common = {
      kind,
      title: existing?.title ?? optionLabel(activityKinds, kind),
      notes: evaluating ? inputText(form, "notes") : existing?.notes ?? "",
      arrangementId: existing?.arrangementId ?? linked?.id ?? null,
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
            interviewer: existing?.kind === kind ? existing.interviewer : linked?.interviewer ?? inputText(form, "interviewer"),
            occurredAt: existing?.kind === kind ? existing.occurredAt : linked?.scheduledAt ?? Date.now(),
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
    {recordingInterview && !arrangement && scheduled.length > 0 && <Choice label="Interview" value={linkId} onChange={setLinkId}
      options={[{ value: "", label: "Record directly" }, ...scheduled.map((item) => ({
        value: item.id, label: `${item.interviewer} · ${formatDate(item.scheduledAt)}`,
      }))]} />}
    {recordingInterview && linked && <p className="workflow-muted">{linked.interviewer} · {formatDate(linked.scheduledAt)}</p>}
    {kind === "interview_arrangement" && <>
      <div className="workflow-fields">
        <Field label="Interviewer"><Input name="interviewer" required maxLength={120} defaultValue={existing?.kind === kind ? existing.interviewer : ""} /></Field>
        <Field label="Scheduled time"><Input name="time" type="datetime-local" required defaultValue={existing?.kind === kind ? localDate(existing.scheduledAt) : ""} /></Field>
      </div>
      <Field label="Location or meeting link"><Input name="location" maxLength={500} defaultValue={existing?.kind === kind ? existing.location : ""} /></Field>
    </>}
    {recordingInterview && !linked && <Field label="Interviewer"><Input name="interviewer" required maxLength={120} /></Field>}
    {evaluating && <>
      <Choice label="Recommendation" value={selection} options={recommendationOptions} onChange={setSelection} />
      <Field label={kind === "interview" ? "Feedback" : "Evaluation"}><Textarea className="" name="notes" maxLength={12000} defaultValue={existing?.notes} /></Field>
    </>}
    {kind === "test" && <div className="workflow-fields">
      <Choice label="Result" value={selection} options={testStatuses} onChange={setSelection} />
      <Field label="Score (optional)"><Input name="score" type="number" min={0} max={100} step={1} defaultValue={existing?.kind === kind ? existing.score ?? "" : ""} /></Field>
    </div>}
    {kind === "offer" && <>
      <Choice label="Status" value={selection} options={offerStatuses} onChange={setSelection} />
      <Field label="Offer terms"><Textarea className="" name="terms" maxLength={12000} defaultValue={existing?.kind === kind ? existing.terms : ""} /></Field>
    </>}
    <FormError message={action.error} />
    <div className="workflow-actions">
      <Button type="submit" disabled={action.pending || (evaluating && !selection)}>{action.pending ? "Saving…" : "Save"}</Button>
      <Button type="button" variant="ghost" disabled={action.pending} onClick={onCancel}>Cancel</Button>
    </div>
  </form>;
}
