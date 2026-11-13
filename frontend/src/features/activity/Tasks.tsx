import { useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FormError } from "@/components/workflow";
import { send, useAction, useApi } from "@/lib/api";
import { Resume } from "../talent/TalentDetail";
import type { TalentDetail } from "../talent/api";
import { ActivityForm } from "./Activities";
import type { PendingEvaluation } from "./api";

type Task = {
  id: string;
  applicationId: string;
  talentId: string;
  candidate: string;
  job: string;
  assignee: string;
  activityId: string | null;
};

export function AssignmentForm({
  applicationId,
  existing,
  onClose,
}: {
  applicationId: string;
  existing?: PendingEvaluation;
  onClose: (sent: boolean) => void;
}) {
  const people =
    useApi<{ id: string; displayName: string; email: string }[]>(
      "/api/evaluators",
    );
  const [assignee, setAssignee] = useState<string | null>(existing?.assigneeId ?? null);
  const action = useAction();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void action.run(async () => {
      if (existing) {
        await send(`/api/evaluation-tasks/${existing.id}`, "PATCH", { expectedAssigneeId: existing.assigneeId, assigneeId: assignee });
      } else {
        await send("/api/evaluation-tasks", "POST", { applicationId, assigneeId: assignee });
      }
      onClose(true);
    });
  }
  return (
    <form className="workflow-form workflow-inset" onSubmit={submit}>
      <h3>{existing ? "Change evaluator" : "Send for evaluation"}</h3>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="evaluation-assignee">Evaluator</FieldLabel>
          <Select
            value={assignee}
            onValueChange={setAssignee}
            disabled={action.pending}
          >
            <SelectTrigger id="evaluation-assignee">
              <SelectValue placeholder="Select an evaluator">
                {
                  people.data?.find((person) => person.id === assignee)
                    ?.displayName
                }
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {people.data?.map((person) => (
                  <SelectItem key={person.id} value={person.id}>
                    {person.displayName} · {person.email}
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
        </Field>
        {people.loading && <p role="status">Loading evaluators…</p>}
        {people.data?.length === 0 && <p>No registered evaluators yet.</p>}
        <FormError message={action.error || people.error || ""} />
        <div className="workflow-actions">
          <Button type="submit" disabled={action.pending || !assignee || Boolean(existing && assignee === existing.assigneeId)}>
            {action.pending ? "Saving…" : existing ? "Save changes" : "Send"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={action.pending}
            onClick={() => onClose(false)}
          >
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function MyTasks() {
  const tasks = useApi<Task[]>("/api/evaluation-tasks");
  const [params, setParams] = useSearchParams();
  const selected = tasks.data?.find(
    (task) => task.id === params.get("task") && !task.activityId,
  );
  const profile = useApi<TalentDetail>(
    selected ? `/api/talent/${selected.talentId}` : null,
  );
  const status = params.get("status") === "completed" ? "completed" : "pending";
  const visible = tasks.data?.filter(
    (task) => Boolean(task.activityId) === (status === "completed"),
  );
  function closeTask() {
    setParams({ status });
  }

  return (
    <div className="talent-content workflow-page">
      <div className="workflow-heading">
        <h1>My Tasks</h1>
      </div>
      <Tabs value="resume_evaluation">
        <TabsList variant="line" aria-label="Task types">
          <TabsTrigger value="resume_evaluation">Resume evaluation</TabsTrigger>
          <TabsTrigger value="interview" disabled>
            Interview feedback
          </TabsTrigger>
          <TabsTrigger value="offer" disabled>
            Offer
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <ToggleGroup
        aria-label="Task status"
        value={[status]}
        onValueChange={(values) => {
          if (values[0]) setParams({ status: values[0] });
        }}
        variant="outline"
      >
        <ToggleGroupItem value="pending">Pending</ToggleGroupItem>
        <ToggleGroupItem value="completed">Completed</ToggleGroupItem>
      </ToggleGroup>
      <FormError message={tasks.error ?? ""} />
      {tasks.error && (
        <Button variant="outline" onClick={tasks.retry}>
          Retry
        </Button>
      )}
      {tasks.loading && <p role="status">Loading tasks…</p>}
      <div className={selected ? "evaluation-layout" : "task-list"}>
        <div className="task-list">
          {selected ? (
            <>
              <div className="workflow-heading">
                <div>
                  <h2>{selected.candidate}</h2>
                  <p>{selected.job}</p>
                </div>
                <Button variant="ghost" onClick={closeTask}>
                  Back to tasks
                </Button>
              </div>
              {profile.loading && <p role="status">Loading resume…</p>}
              <FormError message={profile.error ?? ""} />
              {profile.error && (
                <Button variant="outline" onClick={profile.retry}>
                  Retry
                </Button>
              )}
              {profile.data && <Resume person={profile.data} />}
            </>
          ) : (
            visible?.map((task) => (
              <Card key={task.id}>
                <CardHeader>
                  <CardTitle>{task.candidate}</CardTitle>
                </CardHeader>
                <CardContent className="task-list">
                  <p>{task.job}</p>
                  <p className="workflow-muted">Assigned to {task.assignee}</p>
                  <div className="workflow-actions">
                    <Link
                      to={`/talent/${task.talentId}/applications/${task.applicationId}`}
                    >
                      View application
                    </Link>
                    {!task.activityId && (
                      <Button
                        size="sm"
                        onClick={() => setParams({ status, task: task.id })}
                      >
                        Evaluate resume
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            ))
          )}
          {!selected && visible?.length === 0 && (
            <p className="workflow-muted">No {status} resume evaluations.</p>
          )}
        </div>
        {selected && (
          <Card className="evaluation-task-panel">
            <CardHeader>
              <CardTitle>Resume evaluation</CardTitle>
            </CardHeader>
            <CardContent>
              <ActivityForm
                key={selected.id}
                kind="resume_evaluation"
                path={`/api/evaluation-tasks/${selected.id}/complete`}
                onCancel={closeTask}
                onSaved={(activity) => {
                  tasks.setData(
                    (tasks.data ?? []).map((task) =>
                      task.id === selected.id
                        ? { ...task, activityId: activity.id }
                        : task,
                    ),
                  );
                  closeTask();
                }}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
