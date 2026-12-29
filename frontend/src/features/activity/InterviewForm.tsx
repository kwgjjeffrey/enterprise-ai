import { Drawer, DrawerContent, DrawerTitle, DrawerDescription } from "@/components/omni/ui/drawer";
import { Link } from "react-router-dom";
import { useEffect } from "react";
import { SchemaFields, type FieldOptions } from "@/components/schema-fields";
import { Button } from "@/components/ui/button";
import { usePageForm } from "@/lib/pages/use-form";
import { send, useApi } from "@/lib/api";
import {candidatePage} from "../talent/schema";
import { activityForms } from "./schema";
import type { Activity, Arrangement } from "./api";
import type { User } from "../auth/AuthGate";
export type Office = {name:string;address:string;floors:{name:string;rooms:string[]}[]};
const zoneDefault = Intl.DateTimeFormat().resolvedOptions().timeZone;
import { wallTime, instant } from "./interview-time";
export function InterviewForm({kind,path,existing,arrangement,onCancel,onSaved,error}:{kind:"interview"|"interview_arrangement";path:string;existing?:Activity;arrangement?:Arrangement;onCancel:()=>void;onSaved:(value:Activity)=>void;error?:string}) {
  const people=useApi<{id:string;displayName:string;email:string}[]>("/api/evaluators");
  const applicationId=path.match(/^\/api\/applications\/([^/]+)/)?.[1];
  const defaults=useApi<{interviewerIds:string[]}>(applicationId?"/api/applications/"+applicationId+"/job-people":null);
  const session=useApi<{user:User|null}>("/api/auth/session");
  const offices=useApi<Office[]>(kind==="interview_arrangement"?"/api/config/offices":null);
  const scheduled=existing?.kind==="interview_arrangement"?existing:undefined;
  const zone=scheduled?.timeZone||zoneDefault;
  const start=wallTime(scheduled?.scheduledAt??Date.now()+3600000,zone);
  const end=wallTime(scheduled?.endsAt??(scheduled?.scheduledAt??Date.now()+3600000)+3600000,zone);
  const getOptions=(values:Record<string,unknown>):FieldOptions=>{
    const building=offices.data?.find(b=>b.name===values.building),floor=building?.floors.find(f=>f.name===values.floor);
    const preferred=defaults.data?.interviewerIds??[];
    const interviewers=[...(people.data??[])].sort((a,b)=>Number(preferred.includes(b.id))-Number(preferred.includes(a.id))).map(p=>({value:p.id,label:`${preferred.includes(p.id)?"Job · ":""}${p.displayName} · ${p.email}`}));
    return {interviewers,timeZones:[...new Set([zoneDefault,String(values.timeZone||zoneDefault),"UTC",...Intl.supportedValuesOf("timeZone")])].map(value=>({value,label:value})),
      buildings:(offices.data??[]).map(b=>({value:b.name,label:b.name})),floors:(building?.floors??[]).map(f=>({value:f.name,label:f.name})),rooms:(floor?.rooms??[]).map(value=>({value,label:value}))};
  };
  const form=usePageForm({page:candidatePage,view:kind==="interview_arrangement"?"schedule_interview":"record_feedback",options:()=>getOptions(form.values),
    preparePatch:(input,current)=>{
      const patch={...input};
      if("building"in patch&&patch.building!==current.building){
        if(!("floor"in patch))patch.floor="";
        if(!("meetingRoom"in patch))patch.meetingRoom="";
        if(!("location"in patch))patch.location=offices.data?.find(b=>b.name===patch.building)?.address??"";
      }
      if("floor"in patch&&patch.floor!==current.floor&&!("meetingRoom"in patch))patch.meetingRoom="";
      if("startTime"in patch&&patch.startTime!==current.startTime&&!("endTime"in patch)){
        const [h,m]=String(patch.startTime).split(":").map(Number);
        if(Number.isFinite(h)&&Number.isFinite(m))patch.endTime=`${String((h+1)%24).padStart(2,"0")}:${String(m).padStart(2,"0")}`;
      }
      return patch;
    },ready:!people.loading&&!session.loading&&!defaults.loading&&!(kind==="interview_arrangement"&&offices.loading),error:error||people.error||session.error||defaults.error||offices.error,
    initial:{...existing,activityId:existing?.id??"",arrangementId:arrangement?.id??existing?.arrangementId??"",mode:scheduled?.mode||"on_site",date:start.date,startTime:start.time,endTime:end.time,timeZone:zone,saveToJob:false,interviewer:existing&&"interviewer"in existing?(existing.interviewerId??people.data?.find(p=>p.displayName===existing.interviewer)?.id??""):arrangement?.interviewerId??(kind==="interview_arrangement"?defaults.data?.interviewerIds[0]:session.data?.user?.id)??""},
    actions:{save:async values=>{
      if(existing&&values.saveToJob)throw new Error("Save to job is available only when creating an interview.");
      if(!getOptions(values).interviewers.some(person=>person.value===values.interviewer))throw new Error("Select a registered interviewer.");
      const selected=people.data?.find(person=>person.id===values.interviewer);
      const common={kind,saveToJob:!existing&&kind==="interview_arrangement"&&values.saveToJob===true,interviewerId:selected?.id,title:existing?.title??(kind==="interview"?"Interview feedback":"Interview arrangement"),notes:String(values.notes??existing?.notes??""),arrangementId:arrangement?.id??existing?.arrangementId??null};
      let details:object;
      if(kind==="interview_arrangement") {
        const scheduledAt=instant(String(values.date),String(values.startTime),String(values.timeZone));
        const endDate=String(values.endTime)<=String(values.startTime)
          ? new Date(Date.parse(String(values.date)+"T00:00:00Z")+86400000).toISOString().slice(0,10) : String(values.date);
        const endsAt=instant(endDate,String(values.endTime),String(values.timeZone));
        const selectedBuilding=offices.data?.find(b=>b.name===values.building);
        if(values.building && values.building!==scheduled?.building && !selectedBuilding)throw new Error("Select a configured building.");
        if(selectedBuilding&&values.floor&&!selectedBuilding.floors.some(f=>f.name===values.floor))throw new Error("Select a floor in this building.");
        if(values.meetingRoom&&selectedBuilding&&!selectedBuilding.floors.find(f=>f.name===values.floor)?.rooms.includes(String(values.meetingRoom)))throw new Error("Select a meeting room on this floor.");
        const onsite=values.mode==="on_site";
        details={interviewer:selected?.displayName,mode:values.mode,scheduledAt,endsAt,timeZone:values.timeZone,building:onsite?values.building:"",floor:onsite?values.floor:"",meetingRoom:onsite?values.meetingRoom:"",location:onsite?values.location:"",status:"scheduled",minutes:scheduled?.minutes??""};
      } else details={interviewer:selected?.displayName,outcome:values.outcome,occurredAt:existing?.kind==="interview"?existing.occurredAt:arrangement?.scheduledAt??Date.now()};
      const saved=await send<Activity>(existing?`${path}/${existing.id}`:path,existing?"PUT":"POST",{...common,...details});
      onSaved(saved);return {id:saved.id};
    }},
  });
  const values=form.values;
  const fields=activityForms[kind].fields;
  const shown=Object.fromEntries(Object.entries(fields).filter(([name])=>(!existing||name!=="saveToJob")&&(kind!=="interview_arrangement"||values.mode==="on_site"||!["building","floor","meetingRoom","location"].includes(name))));
  return <form className="workflow-form workflow-inset" onSubmit={event=>{event.preventDefault();form.invoke();}}>
    <h3>{kind==="interview"?"Interview feedback":"Schedule interview"}</h3>
    <div className={kind==="interview_arrangement"?"interview-schedule-fields":"interview-feedback-fields"}><SchemaFields schema={{type:"object",description:"Interview draft",properties:shown,required:activityForms[kind].required,additionalProperties:false}} values={values} change={form.change} disabled={form.pending||!form.ready} options={getOptions(values)}/></div>
    {kind==="interview_arrangement"&&String(values.endTime)<=String(values.startTime)&&<p className="workflow-muted">Ends the following day.</p>}
    {kind==="interview_arrangement"&&(values.mode==="remote"?<p className="workflow-muted">A browser video room and candidate invitation will be available after saving.</p>:!offices.data?.length&&<p className="workflow-muted">No offices configured. Enter a venue or <Link to="/recruitment/settings">configure offices & meeting rooms</Link>.</p>)}
    {form.error&&<p role="alert">{form.error}</p>}
    <div className="workflow-actions"><Button type="submit" disabled={form.pending||!form.ready}>{form.pending?"Saving…":"Save"}</Button><Button type="button" variant="ghost" disabled={form.pending} onClick={onCancel}>Cancel</Button></div>
  </form>;
}
export function InterviewMinutes({path,arrangement,onClose,onSaved}:{path:string;arrangement:Arrangement;onClose:()=>void;onSaved:()=>void}) {
  const form=usePageForm({page:candidatePage,view:"save_minutes",initial:{activityId:arrangement.id,minutes:arrangement.minutes??""},actions:{save:async values=>{
    const result=await send<{id:string}>(`${path}/${arrangement.id}/minutes`,"PUT",{minutes:values.minutes});onSaved();return result;
  }}});
  useEffect(()=>{const warn=(event:BeforeUnloadEvent)=>{if(form.values.minutes!==(arrangement.minutes??"")){event.preventDefault();}};window.addEventListener("beforeunload",warn);return()=>window.removeEventListener("beforeunload",warn);},[form.values.minutes,arrangement.minutes]);
  const close=()=>{if(form.pending)return;if(form.values.minutes===(arrangement.minutes??"")||window.confirm("Discard unsaved interview minutes?"))onClose();};
  return <Drawer open modal={false} onOpenChange={open=>{if(!open)close();}}><DrawerContent className="interview-notes-drawer" onInteractOutside={event=>event.preventDefault()} onCloseAutoFocus={event=>{event.preventDefault();document.getElementById("main-content")?.focus();}}>
    <DrawerTitle>Interview minutes</DrawerTitle>
    <DrawerDescription>Keep the resume open while taking notes. Your draft stays here when switching candidate tabs.</DrawerDescription>
    <p className="workflow-muted">{arrangement.interviewer}</p>
    <p className="workflow-muted">AI recording & transcription · Coming soon</p>
    <SchemaFields schema={{type:"object",description:"Human notes",properties:{minutes:candidatePage.editors!.save_minutes.form.params.properties.minutes},required:[],additionalProperties:false}} values={form.values} change={form.change} disabled={form.pending}/>
    <p className="workflow-muted">Human notes · {String(form.values.minutes??"").length}/12000</p>
    {form.error&&<p role="alert">{form.error}</p>}
    <Button disabled={form.pending||form.values.minutes===(arrangement.minutes??"")} onClick={()=>form.invoke()}>{form.pending?"Saving…":"Save minutes"}</Button>
  </DrawerContent></Drawer>;
}
