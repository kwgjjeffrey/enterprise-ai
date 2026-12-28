import { useEffect } from "react";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs } from "@/components/omni/navigation";
import { SemanticControl } from "@/components/semantic-control";
import { FormError } from "@/components/workflow";
import { SchemaForm } from "@/components/schema-fields";
import { send, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { usePageParams, usePageObservation } from "@/lib/pages/use-page";
import { useViewNavigation } from "@/lib/pages/navigation";
import { ViewFailure } from "@/lib/pages/view-failure";
import { describePage } from "../chat/page-bridge";
import {candidatePage} from "../talent/schema";
import { taskPage } from "./tasks.schema";
import { Resume } from "../talent/TalentDetail";
import type { TalentDetail } from "../talent/api";
import { ActivityForm } from "./Activities";
import type { PendingEvaluation } from "./api";
type InterviewTask={id:string;applicationId:string;talentId:string;candidate:string;job:string;assignee:string;activityId:string|null;scheduledAt:number;endsAt:number|null;timeZone:string;mode:string};
type Task={id:string;applicationId:string;talentId:string;candidate:string;job:string;assignee:string;activityId:string|null};
export function AssignmentForm({applicationId,existing,error,onClose}:{applicationId:string;existing?:PendingEvaluation;error?:string;onClose:(sent:boolean)=>void}){
  const people=useApi<{id:string;displayName:string;email:string}[]>("/api/evaluators");
  const defaults=useApi<{resumeEvaluatorIds:string[]}>("/api/applications/"+applicationId+"/job-people");
  const options=()=>({evaluators:(people.data??[]).map(person=>({value:person.id,label:person.displayName+" · "+person.email}))});
  const form=usePageForm({page:candidatePage,view:"assign_evaluator",initial:{taskId:existing?.id??"",assigneeIds:existing?[existing.assigneeId]:defaults.data?.resumeEvaluatorIds??[],saveToJob:false},options,
    ready:!people.loading&&!defaults.loading,error:error||people.error||defaults.error,actions:{save:async values=>{
      const ids=values.assigneeIds as string[];
      if(!ids.length||ids.some(id=>!people.data?.some(person=>person.id===id)))throw new Error("Select at least one registered evaluator.");
      let id:string;
      if(existing){
        if(ids.length!==1)throw new Error("Choose one evaluator when reassigning an existing request.");
        await send("/api/evaluation-tasks/"+existing.id,"PATCH",{expectedAssigneeId:existing.assigneeId,assigneeId:ids[0],saveToJob:values.saveToJob});id=existing.id;
      } else {
        const saved=await send<{id:string}>("/api/evaluation-tasks","POST",{applicationId,assigneeIds:ids,saveToJob:values.saveToJob});id=saved.id;
      }
      onClose(true);return {id};
    }}});
  return <div className="workflow-form"><h3>{existing?"Change evaluator":"Send for evaluation"}</h3>
    {people.loading&&<p role="status">Loading evaluators…</p>}<SchemaForm controller={form} label={existing?"Save changes":"Send"} onCancel={()=>onClose(false)}/>
  </div>;
}

export function MyTasks() {
  const tasks = useApi<Task[]>("/api/evaluation-tasks");
  const interviews=useApi<InterviewTask[]>("/api/interview-tasks");
  const [params] = useSearchParams();
  const go=useViewNavigation(),location=useLocation(),navigate=useNavigate();
  const controls=usePageParams(taskPage,"main");
  const active=describePage(location.pathname,location.search);
  const type=params.get("type")??"all";
  const status = params.get("status") === "completed" ? "completed" : "pending";
  const resumeTasks=(tasks.data??[]).map(task=>({...task,kind:"resume_evaluation",scheduledAt:null}));
  const interviewTasks=(interviews.data??[]).map(task=>({...task,kind:"interview"}));
  const visible=[...resumeTasks,...interviewTasks].filter(task=>(type==="all"||task.kind===type)&&Boolean(task.activityId)===(status==="completed"));
  usePageObservation(taskPage,"main",controls,!tasks.loading&&!interviews.loading?{items:visible,total:visible.length}:undefined,tasks.error||interviews.error,{enabled:active.view==="main"&&!active.editor});
  useEffect(()=>{if(params.get("task")&&params.get("mode")!=="review"){const next=new URLSearchParams(params);next.set("mode","review");navigate({pathname:location.pathname,search:next.toString(),hash:window.location.hash},{replace:true});}},[params,navigate,location.pathname]);
  const selected = tasks.data?.find(
    (task) => task.id === params.get("task") && !task.activityId,
  );
  const profile = useApi<TalentDetail>(
    selected ? `/api/talent/${selected.talentId}` : null,
  );
  function closeTask() {
    go(taskPage,"main",{status,type});
  }

  return (
    <div className="talent-content workflow-page">
      <div className="workflow-heading">
        <h1>My Tasks</h1>
      </div>
      <Tabs label="Task types" value={type} onChange={next=>go(taskPage,"main",{status,type:next})} items={[
        {value:"all",label:"All tasks",content:null},
        {value:"resume_evaluation",label:"Resume evaluation",content:null},
        {value:"interview",label:"Interview",content:null},
      ]}/>
      <SemanticControl field={taskPage.views.main.params.properties.status} value={status} change={next=>go(taskPage,"main",{status:String(next),type})}/>
      <FormError message={tasks.error||interviews.error||""} />
      {tasks.error && (
        <Button variant="outline" onClick={tasks.retry}>
          Retry
        </Button>
      )}
      {(tasks.loading||interviews.loading) && <p role="status">Loading tasks…</p>}
      {active.editor==="review"&&!tasks.loading&&!selected&&<><ViewFailure page={taskPage} view="review" error="This task is not pending or is not assigned to you."/><p role="alert">This task is not pending or is not assigned to you.</p></>}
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
                  <p className="workflow-muted">{task.kind==="interview"?"Interview":"Resume evaluation"}</p>
                  {task.scheduledAt!==null&&<p>{new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short",timeZone:(task as InterviewTask).timeZone||undefined}).format(task.scheduledAt)}</p>}
                  <p className="workflow-muted">Assigned to {task.assignee}</p>
                  <div className="workflow-actions">
                    <Link
                      to={`/recruitment/talent/${task.talentId}/applications/${task.applicationId}`}
                    >
                      View application
                    </Link>
                    {task.kind==="interview"&&<>
                      <Link to={`/recruitment/applications/${task.applicationId}/talent/${task.talentId}?editor=minutes&activityId=${task.id}`}>Open resume & interview minutes</Link>
                      {!task.activityId&&<Link to={`/recruitment/applications/${task.applicationId}/talent/${task.talentId}?tab=interview&editor=interview&arrangementId=${task.id}`}>Record feedback</Link>}
                    </>}
                    {task.kind==="resume_evaluation"&&!task.activityId && (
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
            <p className="workflow-muted">No {status} tasks.</p>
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
                error={profile.error} loaded={{task:{...selected,kind:"resume_evaluation",scheduledAt:null},record:profile.data}}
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
