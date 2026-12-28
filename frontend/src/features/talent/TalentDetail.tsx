import { recordObject } from "@/features/chat/semantic-objects";
import { useSemanticObject } from "@/features/chat/object-context";
import { InterviewMinutes } from "../activity/InterviewForm";
import type { Activity, Arrangement } from "../activity/api";
import { usePageParams, usePageObservation } from "@/lib/pages/use-page";
import { ViewFailure } from "@/lib/pages/view-failure";
import { describePage } from "../chat/page-bridge";
import { candidatePage } from "./schema";

import { useParams, useLocation, useSearchParams, useNavigate } from "react-router-dom";
import { BriefcaseBusiness, GraduationCap, Mail, MapPin, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs } from "@/components/omni/navigation";
import { Activities } from "../activity/Activities";
import { activityTabs } from "../activity/api";
import { TalentApplicationControls } from "../application/Applications";
import type { Application, ApplicationSummary } from "../application/api";
import { TalentNotes } from "../lead/Notes";
import { useApi, type TalentDetail as TalentProfile } from "./api";
import { WorkflowLink } from "@/components/workflow";
import { AvailabilityBadge, PageError } from "./shared";

export function TalentDetail({ currentUserId }: { currentUserId?: string }) {
  const {id,applicationId:pathApplicationId}=useParams();
  const applicationId=pathApplicationId??new URLSearchParams(window.location.search).get("applicationId")??undefined;
  const applications=useApi<ApplicationSummary[]>(id?"/api/applications?talentId="+id:null);
  const profile = useApi<TalentProfile>("/api/talent/" + encodeURIComponent(id ?? ""));
  const location=useLocation(),active=describePage(location.pathname,location.search);

  return <div className="talent-content profile-content">
    {profile.error&&active.asset_path===candidatePage.asset_path&&<ViewFailure page={candidatePage} view={active.editor??active.view??"resume"} error={profile.error}/>}
    {profile.loading ? (
      <Card className="profile-hero" aria-label="Loading profile" aria-busy="true">
        <div className="grid flex-1 gap-3"><Skeleton className="h-8 w-44" /><Skeleton className="h-4 w-56" /></div>
      </Card>
    ) : profile.status === 404 ? (
      <Card><div className="state-panel"><strong>Profile not found</strong><p>This candidate could not be found in the talent pool.</p></div></Card>
    ) : profile.error ? <Card><PageError message={profile.error} retry={profile.retry} /></Card>
      : profile.data && <Profile key={profile.data.id} person={profile.data} applications={applications} applicationId={applicationId} currentUserId={currentUserId} />}
  </div>;
}

function Profile({ person, applications, applicationId, currentUserId }: { person: TalentProfile; applications: ReturnType<typeof useApi<ApplicationSummary[]>>; applicationId?: string; currentUserId?: string }) {
  const selected = applications.data?.find((item) => item.id === applicationId);
  useSemanticObject(() => {
    if (!applicationId) return recordObject("candidate",person.id,person.name);
    return selected && selected.talentId === person.id
      ? recordObject("application",selected.id,person.name+" · "+selected.jobTitle)
      : null;
  });
  const counts=useApi<import("../application/api").ActivityCounts>(selected?`/api/applications/${selected.id}/activity-counts`:null);
  const [query]=useSearchParams(),location=useLocation(),navigate=useNavigate();
  const tab=query.get("tab")??"resume";
  const minutesId=query.get("editor")==="minutes"?query.get("activityId"):null;
  const minutesRecords=useApi<Activity[]>(minutesId&&applicationId?"/api/applications/"+applicationId+"/activities":null);
  const minutes=minutesRecords.data?.find((item):item is Arrangement=>item.id===minutesId&&item.kind==="interview_arrangement");
  function closeMinutes(){const next=new URLSearchParams(query);next.delete("editor");next.delete("activityId");navigate({pathname:location.pathname,search:next.toString(),hash:location.hash});}
  const active=describePage(location.pathname,location.search);
  function selectTab(value:string){
    const next=new URLSearchParams(query);
    if(value==="resume")next.delete("tab");else next.set("tab",value);
    for(const key of (minutesId?["arrangementId","taskId","panel"]:["editor","activityId","arrangementId","taskId","panel"]))next.delete(key);
    navigate({pathname:location.pathname,search:next.toString(),hash:window.location.hash});
  }
  return <>
    <Card className="profile-hero">
      <div className="profile-topline">
        <h1>{person.name}</h1>
        <TalentApplicationControls talentId={person.id} applications={applications} selected={selected} person={person} activityCounts={counts.data} activityCountError={counts.error} />
      </div>
      <div className="profile-title">
        {(person.headline || person.company) && <p>{person.headline}{person.headline && person.company && <span> at </span>}{person.company}</p>}
        <div className="profile-meta">
          {person.location && <span><MapPin size={15} aria-hidden="true" />{person.location}</span>}
          <span><BriefcaseBusiness size={15} aria-hidden="true" />{person.experienceYears} years of experience</span>
          <AvailabilityBadge value={person.availability} />
        </div>
        <div className="contact-links" role="group" aria-label="Contact">
          {person.email && <a href={"mailto:" + person.email}><Mail size={16} aria-hidden="true" />{person.email}</a>}
          <a href={"tel:" + person.phoneE164}><Phone size={16} aria-hidden="true" />{person.phoneE164}</a>
        </div>
        {person.tags.length > 0 && <div className="profile-skills" role="group" aria-label="Tags">
          {person.tags.map((tag) => <Badge key={tag} variant="outline">{tag}</Badge>)}
        </div>}
        {person.resume.skills.length > 0 && <div className="profile-skills" role="group" aria-label="Skills">
          {person.resume.skills.map((skill) => <Badge key={skill} variant="secondary">{skill}</Badge>)}
        </div>}
      </div>
    </Card>
    {applicationId && applications.data && !selected && <><ViewFailure page={candidatePage} view={active.editor??active.view??"resume"} error="This application could not be found for this candidate."/><p role="alert" className="workflow-error">This application could not be found for this candidate.</p></>}
    {counts.error&&<PageError message="Activity counts could not be loaded." retry={counts.retry}/>}
    <div className="profile-tabs"><Tabs label="Candidate details" value={tab} onChange={selectTab} items={[
      {value:"resume",label:"Resume",content:tab==="resume"?<div className="profile-content">
        <div className="workflow-actions"><WorkflowLink to={"/recruitment/talent/"+person.id+"/edit"}>Edit</WorkflowLink></div>
        <Resume person={person}/>
      </div>:null},
      ...activityTabs.map(({value,label})=>({value,ariaLabel:label,description:applicationId?(counts.error?"Activity count unavailable":counts.data?`${counts.data[value]} ${label.toLowerCase()} records`:"Loading activity count"):"Select an Application to see its activity count",label:<span className="activity-tab-label">{label}{applicationId&&(selected||applications.loading)&&<span className="activity-tab-count" aria-hidden="true" data-empty={counts.data?.[value]===0}>{counts.error?"?":counts.data?.[value]??"—"}</span>}</span>,content:tab!==value?null:selected?<Activities key={selected.id} applicationId={selected.id} tab={value} currentUserId={currentUserId} activityCounts={counts.data} activityCountError={counts.error}/>:<Card><CardContent className="workflow-muted">{applications.loading?"Loading applications…":"Select an application to view its activities."}</CardContent></Card>})),
      {value:"notes",label:"Notes",content:<TalentNotes talentId={person.id} applicationId={applicationId} active={tab==="notes"}/>},
    ]}/></div>
    {minutes&&applicationId&&<InterviewMinutes key={minutes.id} path={"/api/applications/"+applicationId+"/activities"} arrangement={minutes} onClose={closeMinutes} onSaved={minutesRecords.retry}/>}
    {minutesId&&!minutesRecords.loading&&!minutes&&<p role="alert">{minutesRecords.error??"Interview arrangement not found."}</p>}
  </>;
}

export function Resume({ person }: { person: Pick<TalentProfile, "resume"> }) {
  return <div className="profile-content">
    <Card>
      <CardHeader><CardTitle><h2>Overview</h2></CardTitle></CardHeader>
      <CardContent><p className="profile-copy">{person.resume.summary || "No summary available."}</p></CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle><h2>Work experience</h2></CardTitle></CardHeader>
      <CardContent>
        {person.resume.experience.length ? <ol className="timeline">
          {person.resume.experience.map((work, index) => <li key={index}>
            <span className="timeline-mark" aria-hidden="true"><BriefcaseBusiness size={16} /></span>
            <div>
              <div className="timeline-heading"><h3>{work.role}</h3><span>{work.start} – {work.end ?? "Present"}</span></div>
              <p className="timeline-company">{work.company}</p>
              {work.description && <p className="profile-copy whitespace-pre-line">{work.description}</p>}
            </div>
          </li>)}
        </ol> : <p className="profile-copy">No work experience listed.</p>}
      </CardContent>
    </Card>
    {Boolean(person.resume.projects?.length)&&<Card>
      <CardHeader><CardTitle><h2>Projects</h2></CardTitle></CardHeader>
      <CardContent><ol className="timeline">{person.resume.projects?.map((project,index)=><li key={index}>
        <span className="timeline-mark" aria-hidden="true"><BriefcaseBusiness size={16}/></span>
        <div><div className="timeline-heading"><h3>{project.name}</h3>{(project.start||project.end)&&<span>{project.start??""}{project.end?` – ${project.end}`:""}</span>}</div>
          {project.description&&<p className="profile-copy whitespace-pre-line">{project.description}</p>}
          {project.achievements&&<p className="profile-copy whitespace-pre-line">{project.achievements}</p>}
        </div>
      </li>)}</ol></CardContent>
    </Card>}
    <Card>
      <CardHeader><CardTitle><h2>Education</h2></CardTitle></CardHeader>
      <CardContent>
        {person.resume.education.length ? <ol className="timeline">
          {person.resume.education.map((education, index) => <li key={index}>
            <span className="timeline-mark" aria-hidden="true"><GraduationCap size={16} /></span>
            <div><div className="timeline-heading"><h3>{education.school}</h3><span>{education.start||education.end?`${education.start??""} – ${education.end??""}`:education.graduationYear||"Year not specified"}</span></div>
            <p className="profile-copy">{education.degree} · {education.field}</p>
            {education.description&&<p className="profile-copy whitespace-pre-line">{education.description}</p>}</div>
          </li>)}
        </ol> : <p className="profile-copy">No education listed.</p>}
      </CardContent>
    </Card>
  </div>;
}
