import { Link, useLocation, useParams } from "react-router-dom";
import { ArrowLeft, BriefcaseBusiness, GraduationCap, Mail, MapPin, Phone } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { TalentNotes } from "../lead/Notes";
import { TalentApplications } from "../application/Applications";
import { useApi, type TalentDetail as TalentProfile } from "./api";
import { AvailabilityBadge, CandidateAvatar, PageError } from "./shared";

export function TalentDetail() {
  const { id, applicationId } = useParams();
  const { search, hash } = useLocation();
  const profile = useApi<TalentProfile>("/api/talent/" + encodeURIComponent(id ?? ""));
  const person = profile.data;

  return <div className="talent-content profile-content">
    <Link className={buttonVariants({ variant: "ghost", className: "back-link" })} to={{ pathname: "/talent", search, hash }}>
      <ArrowLeft data-icon="inline-start" aria-hidden="true" /> Back to Talent Pool
    </Link>
    {profile.loading ? (
      <Card className="profile-hero" aria-label="Loading profile" aria-busy="true">
        <Skeleton className="size-20 rounded-full" />
        <div className="grid flex-1 gap-3"><Skeleton className="h-8 w-44" /><Skeleton className="h-4 w-56" /></div>
      </Card>
    ) : profile.status === 404 ? (
      <Card><div className="state-panel"><strong>Profile not found</strong><p>This candidate could not be found in the talent pool.</p></div></Card>
    ) : profile.error ? <Card><PageError message={profile.error} retry={profile.retry} /></Card> : person && (
      <>
        <Card className="profile-hero">
          <CandidateAvatar name={person.name} large />
          <div className="profile-title">
            <span className="eyebrow"><span /> CANDIDATE PROFILE</span>
            <h1>{person.name}</h1>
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

        <TalentApplications key={person.id} talentId={person.id} applicationId={applicationId} />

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
        <TalentNotes key={person.id} talentId={person.id} />
      </>
    )}
  </div>;
}
