import type {ActivityCounts} from "../application/api";
import { useEffect, useRef } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { Plus, Video } from "lucide-react";
import { InterviewForm } from "./InterviewForm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SchemaForm } from "@/components/schema-fields";
import { FormError, formatDate, Status } from "@/components/workflow";
import { request, send, useAction, useApi } from "@/lib/api";
import { usePageForm } from "@/lib/pages/use-form";
import { useViewNavigation } from "@/lib/pages/navigation";
import { ViewFailure } from "@/lib/pages/view-failure";
import type { PageSchema } from "@/lib/pages/schema";
import { describePage } from "../chat/page-bridge";
import {candidatePage} from "../talent/schema";
import { PageError } from "../talent/shared";
import { AssignmentForm } from "./Tasks";
import { activityForms } from "./schema";
import { activityKinds, type ActivityTab, arrangementStatuses, offerStatuses, optionLabel, recommendations, testStatuses,
  type Activity, type Arrangement, type PendingEvaluation } from "./api";
type ActivityKind=Activity["kind"];
type Editor={kind:ActivityKind;existing?:Activity;arrangement?:Arrangement};
const activityAction=(kind:string)=>(({resume_evaluation:"record_evaluation",interview_arrangement:"schedule_interview",interview:"record_feedback"}as Record<string,string>)[kind]??"record_"+kind);
const addLabels:Record<ActivityKind,string>={resume_evaluation:"Add evaluation",test:"Add test result",interview_arrangement:"Schedule interview",interview:"Record feedback",offer:"Add offer"};
export function Activities({applicationId,tab,currentUserId,activityCounts,activityCountError=""}:{applicationId:string;tab:ActivityTab;currentUserId?:string;activityCounts?:ActivityCounts;activityCountError?:string}){
  const path="/api/applications/"+applicationId+"/activities",location=useLocation(),route=useParams(),go=useViewNavigation(),navigate=useNavigate();
  const activities=useApi<Activity[]>(path);
  const pendingEvaluations=useApi<PendingEvaluation[]>(tab==="resume_evaluation"?"/api/applications/"+applicationId+"/pending-evaluations":null);
  const revision=useRef(0),fresh=useRef({activities:activities.setData,pending:pendingEvaluations.setData});
  fresh.current={activities:activities.setData,pending:pendingEvaluations.setData};
  useEffect(()=>{
    if(tab!=="resume_evaluation")return;
    let controller:AbortController|undefined;
    const refresh=()=>{
      controller?.abort();controller=new AbortController();const signal=controller.signal,before=revision.current;
      void Promise.all([request<Activity[]>(path,{signal}),request<PendingEvaluation[]>("/api/applications/"+applicationId+"/pending-evaluations",{signal})]).then(([records,pending])=>{
        if(!signal.aborted&&revision.current===before){fresh.current.activities(records);fresh.current.pending(pending);}
      }).catch(()=>{});
    };
    window.addEventListener("focus",refresh);return()=>{controller?.abort();window.removeEventListener("focus",refresh);};
  },[applicationId,tab,path]);
  const query=new URLSearchParams(location.search),requestedEditor=query.get("editor"),activityId=query.get("activityId"),arrangementId=query.get("arrangementId"),taskId=query.get("taskId");
  // Tabs may keep outgoing panels mounted during their transition. Only the owner
  // of an editor can mount its form or register its Agent binding.
  const editorTab=requestedEditor==="interview_arrangement"||requestedEditor==="minutes"?"interview":requestedEditor==="assignment"||requestedEditor==="withdraw"?"resume_evaluation":requestedEditor;
  const editorKind=editorTab===tab?requestedEditor:null;
  const items=activities.data??[],pending=pendingEvaluations.data??[];
  const existing=items.find(item=>item.id===activityId),arrangement=items.find(item=>item.id===arrangementId&&item.kind==="interview_arrangement") as Arrangement|undefined;
  const assignment=pending.find(item=>item.id===taskId);
  const editor=editorKind&&Object.hasOwn(activityForms,editorKind)?{kind:editorKind as ActivityKind,existing,arrangement}:null;
  const minutes=editorKind==="minutes"&&existing?.kind==="interview_arrangement"?existing:null;
  const active=describePage(location.pathname,location.search);
  const visible=items.filter(item=>item.kind===(tab==="interview"?"interview_arrangement":tab));
  const feedbackByArrangement=new Map(items.filter(item=>item.kind==="interview").map(item=>[item.arrangementId,item]));
  const action=useAction();
  const context={id:route.id,applicationId};
  function close(){go(candidatePage,tab,context);}
  function edit(value:Editor){go(candidatePage,activityAction(value.kind),{...context,activityId:value.existing?.id??"",arrangementId:value.arrangement?.id??""});}
  async function cancelInterview(item:Arrangement){
    await send<Activity>(path+"/"+item.id,"PUT",{...item,status:"cancelled"});activities.retry();return {id:item.id};
  }
  async function joinVideo(item:Arrangement){
    const room=await send<{id:string;url:string}>(path+"/"+item.id+"/video","POST",{});
    navigate(room.url);return room;
  }
  const observer=usePageForm({page:candidatePage,view:tab,enabled:active.view===tab&&!active.editor,ready:!activities.loading&&!pendingEvaluations.loading,error:activities.error||pendingEvaluations.error,
    loaded:{activityCounts:activityCounts??null,activityCountError,items:tab==="interview"?items.filter(item=>item.kind==="interview"||item.kind==="interview_arrangement"):visible,pending},
    actions:{join_video:async values=>{
      const selected=items.find(item=>item.id===values.activityId&&item.kind==="interview_arrangement") as Arrangement|undefined;
      if(!selected||selected.status!=="scheduled"||selected.mode!=="remote")throw new Error("Select a scheduled remote interview from this Application.");
      return joinVideo(selected);
    },cancel_interview:async values=>{
      const selected=items.find(item=>item.id===values.activityId&&item.kind==="interview_arrangement") as Arrangement|undefined;
      if(!selected||selected.status!=="scheduled")throw new Error("Select a scheduled interview from this Application.");
      return cancelInterview(selected);
    }},
  });
  const loaded=()=>{revision.current++;activities.retry();pendingEvaluations.retry();close();};
  const recordError=activityId&&!existing?"Activity not found on this Application.":arrangementId&&!arrangement?"Interview arrangement not found.":undefined;
  return <div className="interview-layout"><Card><CardContent className="activity-content">
    {editorKind==="minutes"&&!activities.loading&&!minutes&&<ViewFailure page={candidatePage} view="save_minutes" error={activities.error??"Interview arrangement not found on this Application."}/>}
    {!editor&&editorKind!=="assignment"&&editorKind!=="withdraw"&&<div className="workflow-actions">
      <Button size="sm" variant="outline" onClick={()=>edit({kind:tab==="interview"?"interview_arrangement":tab})}><Plus aria-hidden="true"/>{addLabels[tab==="interview"?"interview_arrangement":tab]}</Button>
      {tab==="interview"&&<Button size="sm" variant="outline" onClick={()=>edit({kind:"interview"})}>Record feedback</Button>}
      {tab==="resume_evaluation"&&<Button size="sm" variant="outline" onClick={()=>go(candidatePage,"assign_evaluator",context)}>Send for evaluation</Button>}
    </div>}
    {editor&&!activities.loading&&<ActivityForm key={editor.kind+":"+activityId+":"+arrangementId} {...editor} path={path} error={recordError} onCancel={close} onSaved={loaded}/>}
    {editorKind==="assignment"&&!pendingEvaluations.loading&&<AssignmentForm applicationId={applicationId} existing={assignment}
      error={taskId&&!assignment?"Evaluation request not found.":assignment&&assignment.assignedById!==currentUserId?"Only the original assigner can change this request.":undefined} onClose={sent=>{if(sent)loaded();else close();}}/>}
    {editorKind==="withdraw"&&!pendingEvaluations.loading&&<WithdrawRequest task={assignment} allowed={assignment?.assignedById===currentUserId} onClose={close} onSaved={loaded}/>}
    {pendingEvaluations.loading&&<p role="status">Loading evaluation requests…</p>}
    <FormError message={pendingEvaluations.error||action.error}/>
    {pending.map(task=><article key={task.id} className="activity-item"><div className="workflow-section-heading">
      <div className="activity-meta"><Badge variant="secondary">Awaiting feedback</Badge><span>{task.assignee}</span></div>
      {task.assignedById===currentUserId&&<div className="workflow-actions">
        <Button size="sm" variant="ghost" onClick={()=>go(candidatePage,"assign_evaluator",{...context,taskId:task.id})}>Change evaluator</Button>
        <Button size="sm" variant="ghost" onClick={()=>go(candidatePage,"withdraw_evaluation",{...context,taskId:task.id})}>Withdraw</Button>
      </div>}
    </div><p className="workflow-muted">Assigned by {task.assignedBy}</p><time className="workflow-muted">{formatDate(task.createdAt)}</time></article>)}
    {activities.loading?<p role="status">Loading…</p>:activities.error?<PageError message={activities.error} retry={activities.retry}/>:
      visible.length?<ol className="activity-list">{visible.map(item=>{
        const feedback=item.kind==="interview_arrangement"?feedbackByArrangement.get(item.id):undefined;
        return <li key={item.id}><ActivityItem activity={item} actions={<>
          {item.kind==="interview_arrangement"&&<Button size="sm" variant="outline" onClick={()=>go(candidatePage,"save_minutes",{...context,activityId:item.id})}>Interview minutes</Button>}
          {item.kind==="interview_arrangement"&&item.status==="scheduled"&&item.mode==="remote"&&<Button size="sm" disabled={action.pending} onClick={()=>void action.run(async()=>{await joinVideo(item);})}><Video data-icon="inline-start" aria-hidden="true"/>Join video interview</Button>}
          {item.kind==="interview_arrangement"&&item.status==="scheduled"&&<><Button size="sm" variant="outline" onClick={()=>edit({kind:"interview",arrangement:item})}>Record feedback</Button>
            <Button size="sm" variant="ghost" disabled={action.pending} onClick={()=>void action.run(async()=>{await cancelInterview(item);})}>Cancel interview</Button></>}
          {(item.kind!=="interview_arrangement"||item.status!=="completed")&&(item.kind!=="resume_evaluation"||item.reviewerId===currentUserId&&Boolean(currentUserId))&&
            <Button size="sm" variant="ghost" aria-label={"Edit "+item.title} onClick={()=>edit({kind:item.kind,existing:item})}>{item.kind==="interview_arrangement"&&item.status==="cancelled"?"Reschedule":"Edit"}</Button>}
        </>}/>{feedback&&<div className="interview-feedback"><ActivityItem activity={feedback} actions={<Button size="sm" variant="ghost" onClick={()=>edit({kind:"interview",existing:feedback})}>Edit feedback</Button>}/></div>}</li>;
      })}</ol>:!pending.length&&!pendingEvaluations.loading&&<p className="workflow-muted">No records yet.</p>}
  </CardContent></Card></div>;
}
function WithdrawRequest({task,allowed,onClose,onSaved}:{task?:PendingEvaluation;allowed:boolean;onClose:()=>void;onSaved:()=>void}){
  const form=usePageForm({page:candidatePage,view:"withdraw_evaluation",error:!task?"Evaluation request not found.":!allowed?"Only the original assigner can withdraw this request.":undefined,
    actions:{save:async()=>{
      await send("/api/evaluation-tasks/"+task!.id+"/withdraw","POST",{expectedAssigneeId:task!.assigneeId});onSaved();return{id:task!.id};
    }}});
  return <div className="workflow-form"><p>Withdraw this evaluation request from {task?.assignee}?</p><SchemaForm controller={form} label="Withdraw request" onCancel={onClose}/></div>;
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
          new Intl.DateTimeFormat(undefined,{dateStyle:"medium",timeStyle:"short",timeZone:activity.timeZone||undefined}).format(activity.scheduledAt),
          activity.endsAt ? "– " + new Intl.DateTimeFormat(undefined,{timeStyle:"short",timeZone:activity.timeZone||undefined}).format(activity.endsAt) : "",
          activity.timeZone,
          activity.mode === "remote" ? "Remote" : activity.mode === "on_site" ? "On site" : "",
          activity.building, activity.floor, activity.meetingRoom,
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

function LegacyActivityForm({kind,path,existing,arrangement,onCancel,onSaved,page=candidatePage,view=activityAction(kind),ready=true,error,loaded}:Editor&{
  path:string;onCancel:()=>void;onSaved:(activity:Activity)=>void;page?:PageSchema;view?:string;ready?:boolean;error?:string;loaded?:object;
}){
  const presets=useApi<string[]>(kind==="resume_evaluation"?"/api/evaluation-reasons":null);
  const initial:Record<string,unknown>={...existing,activityId:existing?.id??"",arrangementId:arrangement?.id??existing?.arrangementId??""};
  if(kind==="interview")initial.interviewer=existing?.kind===kind?existing.interviewer:arrangement?.interviewer??"";
  const form=usePageForm({page,view,initial,ready,error,loaded,options:()=>({reasons:(presets.data??[]).map(value=>({value,label:value}))}),
    actions:{save:async values=>{
      const common={kind,title:existing?.title??optionLabel(activityKinds,kind),notes:kind==="resume_evaluation"||kind==="interview"?String(values.notes??""):existing?.notes??"",arrangementId:existing?.arrangementId??arrangement?.id??null};
      let details:Record<string,unknown>;
      switch(kind){
        case"resume_evaluation":details={reviewer:existing?.kind===kind?existing.reviewer:"",outcome:values.outcome,reasons:values.reasons};break;
        case"test":details={status:values.status,score:values.score};break;
        case"interview_arrangement":details={interviewer:values.interviewer,scheduledAt:values.scheduledAt,location:values.location,status:"scheduled"};break;
        case"interview":details={interviewer:values.interviewer,occurredAt:existing?.kind===kind?existing.occurredAt:arrangement?.scheduledAt??Date.now(),outcome:values.outcome};break;
        case"offer":details={status:values.status,terms:values.terms};break;
      }
      const saved=await send<Activity>(existing?path+"/"+existing.id:path,existing?"PUT":"POST",{...common,...details});
      onSaved(saved);return{id:saved.id};
    }},
  });
  return <><FormError message={presets.error??""}/><SchemaForm controller={form} label="Save" options={{reasons:(presets.data??[]).map(value=>({value,label:value}))}} onCancel={onCancel}/></>;
}

export function ActivityForm(props: Editor & {path:string;onCancel:()=>void;onSaved:(activity:Activity)=>void;page?:PageSchema;view?:string;ready?:boolean;error?:string;loaded?:object}) {
  return props.kind === "interview" || props.kind === "interview_arrangement" ? <InterviewForm {...props} kind={props.kind}/> : <LegacyActivityForm {...props}/>;
}
