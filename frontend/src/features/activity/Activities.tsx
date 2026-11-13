import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { AssignmentForm } from "./Tasks";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  FieldGroup,
  Field as FormField,
  FieldLabel,
} from "@/components/ui/field";
import { Textarea } from "@/components/ui/textarea";
import {
  Field,
  FormError,
  formatDate,
  inputText,
  Status,
} from "@/components/workflow";
import { request, send, useAction, useApi } from "@/lib/api";
import { PageError } from "../talent/shared";
import {
  activityKinds,
  type ActivityTab,
  arrangementStatuses,
  offerStatuses,
  optionLabel,
  recommendations,
  testStatuses,
  type Activity,
  type Arrangement,
  type PendingEvaluation,
} from "./api";

type ActivityKind = Activity["kind"];
type Editor = {
  kind: ActivityKind;
  existing?: Activity;
  arrangement?: Arrangement;
};
const addLabels: Record<ActivityKind, string> = {
  resume_evaluation: "Add evaluation",
  test: "Add test result",
  interview_arrangement: "Schedule interview",
  interview: "Record feedback",
  offer: "Add offer",
};

export function Activities({
  applicationId,
  tab,
  currentUserId,
}: {
  applicationId: string;
  tab: ActivityTab;
  currentUserId?: string;
}) {
  const path = `/api/applications/${applicationId}/activities`;
  const activities = useApi<Activity[]>(path);
  const pendingEvaluations = useApi<PendingEvaluation[]>(tab === "resume_evaluation" ? `/api/applications/${applicationId}/pending-evaluations` : null);
  const dataRevision = useRef(0);
  const refreshedData = useRef({ activities: activities.setData, pending: pendingEvaluations.setData });
  refreshedData.current = { activities: activities.setData, pending: pendingEvaluations.setData };
  useEffect(() => {
    if (tab !== "resume_evaluation") return;
    let controller: AbortController | undefined;
    const refresh = () => {
      controller?.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const revision = dataRevision.current;
      void Promise.all([
        request<Activity[]>(`/api/applications/${applicationId}/activities`, { signal }),
        request<PendingEvaluation[]>(`/api/applications/${applicationId}/pending-evaluations`, { signal }),
      ]).then(([records, assignments]) => {
        if (signal.aborted || revision !== dataRevision.current) return;
        refreshedData.current.activities(records);
        refreshedData.current.pending(assignments);
      }).catch(() => { /* Keep the current content when a background refresh fails. */ });
    };
    window.addEventListener("focus", refresh);
    return () => { controller?.abort(); window.removeEventListener("focus", refresh); };
  }, [applicationId, tab]);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [assignmentMessage, setAssignmentMessage] = useState("");
  const [editingAssignment, setEditingAssignment] = useState<PendingEvaluation | null>(null);
  const [withdrawing, setWithdrawing] = useState<PendingEvaluation | null>(null);
  const [assigning, setAssigning] = useState(false);
  const action = useAction();
  const items = activities.data ?? [];
  const feedbackByArrangement = new Map(
    items
      .filter((item) => item.kind === "interview")
      .map((item) => [item.arrangementId, item]),
  );
  const visible = items.filter(
    (item) =>
      item.kind === (tab === "interview" ? "interview_arrangement" : tab),
  );

  function cancelInterview(item: Arrangement) {
    void action.run(async () => {
      await send<Activity>(`${path}/${item.id}`, "PUT", {
        ...item,
        status: "cancelled",
      });
      activities.retry();
    });
  }

  return (
    <Card>
      <CardContent className="activity-panel">
        {editor ? (
          <ActivityForm
            key={editor.existing?.id ?? editor.arrangement?.id ?? editor.kind}
            path={path}
            {...editor}
            onCancel={() => setEditor(null)}
            onSaved={(saved) => {
              dataRevision.current++;
              setEditor(null);
              if (saved.kind === "resume_evaluation") {
                activities.setData([saved, ...items.filter(item => item.id !== saved.id)]);
              } else { activities.retry(); }
            }}
          />
        ) : (
          !activities.loading &&
          !activities.error && (
            <div className="workflow-actions">
              {tab === "interview" ? (
                <>
                  <Button
                    size="sm"
                    onClick={() => setEditor({ kind: "interview_arrangement" })}
                  >
                    <Plus aria-hidden="true" />
                    Schedule interview
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setEditor({ kind: "interview" })}
                  >
                    Record feedback directly
                  </Button>
                </>
              ) : (
                <Button size="sm" onClick={() => setEditor({ kind: tab })}>
                  <Plus aria-hidden="true" />
                  {addLabels[tab]}
                </Button>
              )}
        {tab === "resume_evaluation" && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setAssignmentMessage("");
                setEditingAssignment(null);
                setAssigning(true);
              }}
            >
              Send for evaluation
            </Button>
        )}
            </div>
          )
        )}
        {assignmentMessage && <p role="status">{assignmentMessage}</p>}
        {(assigning || editingAssignment) && (
          <AssignmentForm
            key={editingAssignment?.id ?? "new-assignment"}
            applicationId={applicationId}
            existing={editingAssignment ?? undefined}
            onClose={(sent) => {
              setAssigning(false);
              setAssignmentMessage(sent ? (editingAssignment ? "Evaluator updated." : "Evaluation task sent.") : "");
              setEditingAssignment(null);
              if (sent) { dataRevision.current++; pendingEvaluations.retry(); }
            }}
          />
        )}
        <FormError message={action.error} />
        {tab === "resume_evaluation" && <>
          {pendingEvaluations.loading && <p role="status">Loading evaluation assignments…</p>}
          {pendingEvaluations.error && <PageError message={pendingEvaluations.error} retry={pendingEvaluations.retry} />}
          {Boolean(pendingEvaluations.data?.length) && <ol className="activity-list" aria-label="Pending resume evaluations">
            {pendingEvaluations.data?.map(task => <li key={task.id}>
              <article className="activity-item">
                <div className="workflow-section-heading">
                  <div className="activity-meta"><Badge variant="secondary">Awaiting feedback</Badge><span>{task.assignee}</span></div>
                  {task.assignedById === currentUserId && <div className="workflow-actions">
                    <Button size="sm" variant="ghost" disabled={action.pending} onClick={() => { setAssigning(false); setEditingAssignment(task); setWithdrawing(null); setAssignmentMessage(""); }}>Change evaluator</Button>
                    <Button size="sm" variant="ghost" disabled={action.pending} onClick={() => { setWithdrawing(task); setAssignmentMessage(""); }}>Withdraw</Button>
                  </div>}
                </div>
                {withdrawing?.id === task.id && <div className="workflow-inset">
                  <p>Withdraw this evaluation request from {task.assignee}?</p>
                  <div className="workflow-actions">
                    <Button size="sm" variant="outline" disabled={action.pending} onClick={() => { void action.run(async () => {
                      await send(`/api/evaluation-tasks/${task.id}/withdraw`, "POST", { expectedAssigneeId: task.assigneeId });
                      dataRevision.current++;
                      pendingEvaluations.setData((pendingEvaluations.data ?? []).filter(item => item.id !== task.id));
                      setWithdrawing(null);
                      if (editingAssignment?.id === task.id) setEditingAssignment(null);
                      setAssignmentMessage("Evaluation request withdrawn.");
                    }); }}>{action.pending ? "Withdrawing…" : "Withdraw request"}</Button>
                    <Button size="sm" variant="ghost" disabled={action.pending} onClick={() => setWithdrawing(null)}>Keep arrangement</Button>
                  </div>
                </div>}
                <p className="workflow-muted">Assigned by {task.assignedBy}</p>
                <time className="workflow-muted" dateTime={new Date(task.createdAt).toISOString()}>{formatDate(task.createdAt)}</time>
              </article>
            </li>)}
          </ol>}
        </>}

        {activities.loading ? (
          <p role="status">Loading…</p>
        ) : activities.error ? (
          <PageError message={activities.error} retry={activities.retry} />
        ) : visible.length ? (
          <ol className="activity-list">
            {visible.map((item) => {
              const isArrangement = item.kind === "interview_arrangement";
              const feedback = isArrangement
                ? feedbackByArrangement.get(item.id)
                : undefined;
              return (
                <li key={item.id}>
                  <ActivityItem
                    activity={item}
                    actions={
                      <>
                        {isArrangement && item.status === "scheduled" && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                setEditor({
                                  kind: "interview",
                                  arrangement: item,
                                })
                              }
                            >
                              Record feedback
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={action.pending}
                              onClick={() => cancelInterview(item)}
                            >
                              Cancel interview
                            </Button>
                          </>
                        )}
                        {(!isArrangement || item.status !== "completed") && (item.kind !== "resume_evaluation" || item.reviewerId === currentUserId && Boolean(currentUserId)) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setEditor({ kind: item.kind, existing: item })
                            }
                            aria-label={`Edit ${item.title}`}
                          >
                            {isArrangement && item.status === "cancelled"
                              ? "Reschedule"
                              : "Edit"}
                          </Button>
                        )}
                      </>
                    }
                  />
                  {feedback && (
                    <div className="interview-feedback">
                      <ActivityItem
                        activity={feedback}
                        actions={
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              setEditor({
                                kind: "interview",
                                existing: feedback,
                              })
                            }
                          >
                            Edit feedback
                          </Button>
                        }
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        ) : (
          !(tab === "resume_evaluation" && (pendingEvaluations.loading || pendingEvaluations.error || pendingEvaluations.data?.length)) && <p className="workflow-muted">No records yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

function ActivityItem({
  activity,
  actions,
}: {
  activity: Activity;
  actions: React.ReactNode;
}) {
  const summary = activitySummary(activity);
  return (
    <article className="activity-item">
      <div className="workflow-section-heading">
        <div className="activity-meta">
          {activity.kind === "interview" ? (
            <h3>Feedback</h3>
          ) : (
            !activityKinds.some(({ label }) => label === activity.title) && (
              <h3>{activity.title}</h3>
            )
          )}
          <Status value={summary.status}>{summary.label}</Status>
          {summary.info && <span>{summary.info}</span>}
        </div>
        <div className="workflow-actions">{actions}</div>
      </div>
      {activity.kind === "offer" && activity.terms && (
        <p className="workflow-prose">{activity.terms}</p>
      )}
      {activity.kind === "resume_evaluation" && (
        <div className="evaluation-reasons">
          {activity.reasons?.map((reason) => (
            <Badge key={reason} variant="secondary">
              {reason}
            </Badge>
          ))}
        </div>
      )}
      {activity.notes && <p className="workflow-prose">{activity.notes}</p>}
      <time
        className="workflow-muted"
        dateTime={new Date(activity.createdAt).toISOString()}
      >
        {formatDate(activity.createdAt)}
      </time>
    </article>
  );
}

function activitySummary(activity: Activity) {
  switch (activity.kind) {
    case "resume_evaluation":
      return {
        status: activity.outcome,
        label: optionLabel(recommendations, activity.outcome),
        info: activity.reviewerId
          ? activity.reviewer
          : "Unknown evaluator (legacy record)",
      };
    case "test":
      return {
        status: activity.status,
        label: optionLabel(testStatuses, activity.status),
        info: activity.score === null ? "" : `Score ${activity.score}/100`,
      };
    case "interview_arrangement":
      return {
        status: activity.status,
        label:
          activity.status === "completed"
            ? "Completed"
            : optionLabel(arrangementStatuses, activity.status),
        info: [
          formatDate(activity.scheduledAt),
          activity.interviewer,
          activity.location,
        ]
          .filter(Boolean)
          .join(" · "),
      };
    case "interview":
      return {
        status: activity.outcome,
        label: optionLabel(recommendations, activity.outcome),
        info: `${activity.interviewer} · ${formatDate(activity.occurredAt)}`,
      };
    case "offer":
      return {
        status: activity.status,
        label: optionLabel(offerStatuses, activity.status),
        info: "",
      };
  }
}

function localDate(timestamp: number) {
  const date = new Date(timestamp);
  return new Date(timestamp - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function defaultSelection(kind: ActivityKind, existing?: Activity) {
  if (existing)
    return "status" in existing ? existing.status : existing.outcome;
  if (kind === "test") return "pending";
  if (kind === "offer") return "draft";
  return "";
}

export function ActivityForm({
  kind,
  path,
  existing,
  arrangement,
  onCancel,
  onSaved,
}: Editor & {
  path: string;
  onCancel: () => void;
  onSaved: (activity: Activity) => void;
}) {
  const presets = useApi<string[]>(
    kind === "resume_evaluation" ? "/api/evaluation-reasons" : null,
  );
  const [reasons, setReasons] = useState<string[]>(
    existing?.kind === "resume_evaluation" ? (existing.reasons ?? []) : [],
  );
  const [reasonInput, setReasonInput] = useState("");
  const [selection, setSelection] = useState<string>(() =>
    defaultSelection(kind, existing),
  );
  const action = useAction();
  const evaluating = kind === "resume_evaluation" || kind === "interview";
  const recordingInterview = kind === "interview" && !existing;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const common = {
      kind,
      title: existing?.title ?? optionLabel(activityKinds, kind),
      notes: evaluating ? inputText(form, "notes") : (existing?.notes ?? ""),
      arrangementId: existing?.arrangementId ?? arrangement?.id ?? null,
    };
    void action.run(async () => {
      let details;
      switch (kind) {
        case "resume_evaluation":
          details = {
            reviewer: existing?.kind === kind ? existing.reviewer : "",
            outcome: selection,
            reasons,
          };
          break;
        case "test": {
          const score = inputText(form, "score");
          details = {
            status: selection,
            score: score === "" ? null : Number(score),
          };
          break;
        }
        case "interview_arrangement": {
          const scheduledAt = new Date(inputText(form, "time")).getTime();
          if (!Number.isFinite(scheduledAt))
            throw new Error("Enter a valid date and time.");
          details = {
            interviewer: inputText(form, "interviewer"),
            scheduledAt,
            location: inputText(form, "location"),
            status: "scheduled",
          };
          break;
        }
        case "interview":
          details = {
            interviewer:
              existing?.kind === kind
                ? existing.interviewer
                : (arrangement?.interviewer ?? inputText(form, "interviewer")),
            occurredAt:
              existing?.kind === kind
                ? existing.occurredAt
                : (arrangement?.scheduledAt ?? Date.now()),
            outcome: selection,
          };
          break;
        case "offer":
          details = { status: selection, terms: inputText(form, "terms") };
          break;
      }
      const saved = await send<Activity>(
        existing ? `${path}/${existing.id}` : path,
        existing ? "PUT" : "POST",
        { ...common, ...details },
      );
      onSaved(saved);
    });
  }

  return (
    <form className="workflow-form workflow-inset" onSubmit={save}>
      <FieldGroup>
        {kind === "interview" && (
          <h3 className="font-semibold">
            {existing ? "Edit feedback" : "Record feedback"}
          </h3>
        )}
        {recordingInterview && arrangement && (
          <p className="workflow-muted">
            {arrangement.interviewer} · {formatDate(arrangement.scheduledAt)}
          </p>
        )}
        {kind === "interview_arrangement" && (
          <>
            <div className="workflow-fields">
              <Field label="Interviewer">
                <Input
                  name="interviewer"
                  required
                  maxLength={120}
                  defaultValue={
                    existing?.kind === kind ? existing.interviewer : ""
                  }
                />
              </Field>
              <Field label="Scheduled time">
                <Input
                  name="time"
                  type="datetime-local"
                  required
                  defaultValue={
                    existing?.kind === kind
                      ? localDate(existing.scheduledAt)
                      : ""
                  }
                />
              </Field>
            </div>
            <Field label="Location or meeting link">
              <Input
                name="location"
                maxLength={500}
                defaultValue={existing?.kind === kind ? existing.location : ""}
              />
            </Field>
          </>
        )}
        {recordingInterview && !arrangement && (
          <Field label="Interviewer">
            <Input name="interviewer" required maxLength={120} />
          </Field>
        )}
        {evaluating && (
          <>
            <PillChoice
              label={
                kind === "resume_evaluation" ? "Decision" : "Recommendation"
              }
              value={selection}
              options={
                kind === "resume_evaluation"
                  ? recommendations.filter(
                      (item) => item.value === "yes" || item.value === "no",
                    )
                  : recommendations
              }
              onChange={setSelection}
            />
            {kind === "resume_evaluation" && (
              <FormField>
                <FieldLabel htmlFor="evaluation-reason">Reasons</FieldLabel>
                <ToggleGroup
                  multiple
                  value={reasons}
                  onValueChange={setReasons}
                  variant="outline"
                  size="sm"
                  className="flex-wrap"
                  aria-label="Reasons"
                >
                  {Array.from(
                    new Set([...(presets.data ?? []), ...reasons]),
                  ).map((reason) => (
                    <ToggleGroupItem key={reason} value={reason}>
                      {reason}
                    </ToggleGroupItem>
                  ))}
                </ToggleGroup>
                <Input
                  id="evaluation-reason"
                  value={reasonInput}
                  maxLength={120}
                  placeholder="Add a reason and press Enter"
                  onChange={(event) => setReasonInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      const value = reasonInput.trim();
                      if (value)
                        setReasons((values) =>
                          Array.from(new Set([...values, value])),
                        );
                      setReasonInput("");
                    }
                  }}
                />
              </FormField>
            )}
            <Field label={kind === "interview" ? "Feedback" : "Notes"}>
              <Textarea
                className=""
                name="notes"
                maxLength={12000}
                defaultValue={existing?.notes}
              />
            </Field>
          </>
        )}
        {kind === "test" && (
          <div className="workflow-fields">
            <PillChoice
              label="Result"
              value={selection}
              options={testStatuses}
              onChange={setSelection}
            />
            <Field label="Score (optional)">
              <Input
                name="score"
                type="number"
                min={0}
                max={100}
                step={1}
                defaultValue={
                  existing?.kind === kind ? (existing.score ?? "") : ""
                }
              />
            </Field>
          </div>
        )}
        {kind === "offer" && (
          <>
            <PillChoice
              label="Status"
              value={selection}
              options={offerStatuses}
              onChange={setSelection}
            />
            <Field label="Offer terms">
              <Textarea
                className=""
                name="terms"
                maxLength={12000}
                defaultValue={existing?.kind === kind ? existing.terms : ""}
              />
            </Field>
          </>
        )}
        <FormError message={action.error} />
        <div className="workflow-actions">
          <Button
            type="submit"
            disabled={action.pending || (evaluating && !selection)}
          >
            {action.pending ? "Saving…" : "Save"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={action.pending}
            onClick={onCancel}
          >
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

function PillChoice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className="workflow-field">
      <span id={id}>{label}</span>
      <ToggleGroup
        aria-labelledby={id}
        value={value ? [value] : []}
        onValueChange={(values) => onChange(values[0] ?? "")}
        variant="outline"
      >
        {options.map((option) => (
          <ToggleGroupItem key={option.value} value={option.value}>
            {option.label}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}
