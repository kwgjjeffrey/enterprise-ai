import { useState } from "react";
import { useParams } from "react-router-dom";
import { BriefcaseBusiness, GraduationCap, Mail, MapPin, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Activities, type ActivityKind } from "../activity/Activities";
import { activityKinds } from "../activity/api";
import { TalentApplicationControls } from "../application/Applications";
import type { ApplicationSummary } from "../application/api";
import { TalentNotes } from "../lead/Notes";
import { useApi, type TalentDetail as TalentProfile } from "./api";
import { AvailabilityBadge, PageError } from "./shared";

type ProfileTab = "resume" | ActivityKind | "notes";

export function TalentDetail() {
  const { id, applicationId } = useParams();
  const profile = useApi<TalentProfile>("/api/talent/" + encodeURIComponent(id ?? ""));

  return <div className="talent-content profile-content">
    {profile.loading ? (
      <Card className="profile-hero" aria-label="Loading profile" aria-busy="true">
        <div className="grid flex-1 gap-3"><Skeleton className="h-8 w-44" /><Skeleton className="h-4 w-56" /></div>
      </Card>
    ) : profile.status === 404 ? (
      <Card><div className="state-panel"><strong>Profile not found</strong><p>This candidate could not be found in the talent pool.</p></div></Card>
    ) : profile.error ? <Card><PageError message={profile.error} retry={profile.retry} /></Card>
      : profile.data && <Profile key={profile.data.id} person={profile.data} applicationId={applicationId} />}
  </div>;
}

function Profile({ person, applicationId }: { person: TalentProfile; applicationId?: string }) {
  const applications = useApi<ApplicationSummary[]>("/api/applications?talentId=" + person.id);
  const selected = applications.data?.find((item) => item.id === applicationId);
  const [tab, setTab] = useState<ProfileTab>("resume");
  const [feedback, setFeedback] = useState<{ applicationId: string; arrangementId: string }>();

  function switchTab(next: ProfileTab, arrangementId?: string) {
    setTab(next);
    setFeedback(selected && arrangementId ? { applicationId: selected.id, arrangementId } : undefined);
  }

  return <>
    <Card className="profile-hero">
      <div className="profile-topline">
        <h1>{person.name}</h1>
        <TalentApplicationControls talentId={person.id} applications={applications} selected={selected} />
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
        {person.resume.skills.length > 0 && <div className="profile-skills" role="group" aria-label="Skills">
          {person.resume.skills.map((skill) => <Badge key={skill} variant="secondary">{skill}</Badge>)}
        </div>}
      </div>
    </Card>
    {applicationId && applications.data && !selected && <p role="alert" className="workflow-error">This application could not be found for this candidate.</p>}
    <Tabs value={tab} onValueChange={(next) => switchTab(next as ProfileTab)} className="profile-tabs">
      <div className="profile-tab-strip">
        <TabsList variant="line" aria-label="Candidate details">
          <TabsTrigger value="resume">Resume</TabsTrigger>
          {activityKinds.map(({ value, label }) => <TabsTrigger key={value} value={value}>{label}</TabsTrigger>)}
          <TabsTrigger value="notes">Notes</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="resume"><Resume person={person} /></TabsContent>
      {activityKinds.map(({ value }) => <TabsContent key={value} value={value}>
        {selected ? <Activities key={selected.id} applicationId={selected.id} kind={value}
          arrangementId={value === "interview" && feedback?.applicationId === selected.id ? feedback.arrangementId : undefined}
          onNavigate={switchTab} />
          : <Card><CardContent className="workflow-muted">{applications.loading ? "Loading applications…" : "Select an application to view its activities."}</CardContent></Card>}
      </TabsContent>)}
      <TabsContent value="notes" keepMounted><TalentNotes talentId={person.id} /></TabsContent>
    </Tabs>
  </>;
}

function Resume({ person }: { person: TalentProfile }) {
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
              {work.description && <p className="profile-copy">{work.description}</p>}
            </div>
          </li>)}
        </ol> : <p className="profile-copy">No work experience listed.</p>}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle><h2>Education</h2></CardTitle></CardHeader>
      <CardContent>
        {person.resume.education.length ? <ol className="timeline">
          {person.resume.education.map((education, index) => <li key={index}>
            <span className="timeline-mark" aria-hidden="true"><GraduationCap size={16} /></span>
            <div><div className="timeline-heading"><h3>{education.school}</h3><span>{education.graduationYear}</span></div>
            <p className="profile-copy">{education.degree} · {education.field}</p></div>
          </li>)}
        </ol> : <p className="profile-copy">No education listed.</p>}
      </CardContent>
    </Card>
  </div>;
}
