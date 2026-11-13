import { useEffect } from "react";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { FormError } from "@/components/workflow";
import { SchemaForm } from "@/components/schema-fields";
import { send, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { usePageParams, usePageObservation } from "@/lib/pages/use-page";
import { useViewNavigation } from "@/lib/pages/navigation";
import { ViewFailure } from "@/lib/pages/view-failure";
import { describePage } from "../chat/page-bridge";
import { applicationPage } from "../application/schema";
import { taskPage } from "./tasks.schema";
import { Resume } from "../talent/TalentDetail";
import type { TalentDetail } from "../talent/api";
import { ActivityForm } from "./Activities";
import type { PendingEvaluation } from "./api";
type Task={id:string;applicationId:string;talentId:string;candidate:string;job:string;assignee:string;activityId:string|null};
export function AssignmentForm({applicationId,existing,error,onClose}:{applicationId:string;existing?:PendingEvaluation;error?:string;onClose:(sent:boolean)=>void}){
  const people=useApi<{id:string;displayName:string;email:string}[]>("/api/evaluators");
  const form=usePageForm({page:applicationPage,view:"assignment",initial:{taskId:existing?.id??"",assigneeId:existing?.assigneeId??""},options:()=>({evaluators:(people.data??[]).map(person=>({value:person.id,label:person.displayName+" · "+person.email}))}),
    ready:!people.loading,error:error||people.error,actions:{save:async values=>{
      if(!people.data?.some(person=>person.id===values.assigneeId))throw new Error("Select a registered evaluator.");
      let id:string;
      if(existing){await send("/api/evaluation-tasks/"+existing.id,"PATCH",{expectedAssigneeId:existing.assigneeId,assigneeId:values.assigneeId});id=existing.id;}
      else{id=await send<string>("/api/evaluation-tasks","POST",{applicationId,assigneeId:values.assigneeId});}
      onClose(true);return {id};
    }}});
  return <div className="workflow-form"><h3>{existing?"Change evaluator":"Send for evaluation"}</h3>
    {people.loading&&<p role="status">Loading evaluators…</p>}<SchemaForm controller={form} label={existing?"Save changes":"Send"} options={{evaluators:(people.data??[]).map(person=>({value:person.id,label:person.displayName+" · "+person.email}))}} onCancel={()=>onClose(false)}/>
  </div>;
}
export function MyTasks() {
  const tasks = useApi<Task[]>("/api/evaluation-tasks");
  const [params] = useSearchParams();
  const go=useViewNavigation(),location=useLocation(),navigate=useNavigate();
  const controls=usePageParams(taskPage,"list");
  const active=describePage(location.pathname,location.search);
  usePageObservation(taskPage,"list",controls,tasks.data?{
    items:tasks.data.filter(task=>Boolean(task.activityId)===(params.get("status")==="completed")),
    total:tasks.data.filter(task=>Boolean(task.activityId)===(params.get("status")==="completed")).length,
  }:undefined,tasks.error,{enabled:active.view==="list"});
  useEffect(()=>{if(params.get("task")&&params.get("mode")!=="review"){const next=new URLSearchParams(params);next.set("mode","review");navigate({pathname:location.pathname,search:next.toString(),hash:window.location.hash},{replace:true});}},[params,navigate,location.pathname]);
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
    go(taskPage,"list",{status});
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
          if (values[0]) go(taskPage,"list",{ status: values[0] });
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
      {active.view==="review"&&!tasks.loading&&!selected&&<><ViewFailure page={taskPage} view="review" error="This task is not pending or is not assigned to you."/><p role="alert">This task is not pending or is not assigned to you.</p></>}
      <div className={selected ? "evaluation-layout" : "task-list"}>
        <div className="task-list">
          {selected ? (
            <>
              <div className="workflow-heading">
                <div>
                  <h2>{selected.candidate}</h2>
                  <p>{selected.job}</p>
                </div>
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
                        onClick={() => go(taskPage,"review",{status,task:task.id})}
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
                page={taskPage} view="review" ready={Boolean(profile.data)}
                error={profile.error} loaded={{task:selected,record:profile.data}}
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
