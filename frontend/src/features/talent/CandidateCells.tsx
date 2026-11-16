import type {ReactNode} from "react";
import {Link, type To} from "react-router-dom";
import {Badge} from "@/components/ui/badge";
import {TableCell} from "@/components/ui/table";
import {CandidateAvatar} from "./shared";
import type {TalentSummary} from "./api";

/** The same decision information is displayed in Talent and Application lists. */
export function CandidateCells({candidate,href,context,showTags=true}:{candidate:TalentSummary;href:To;context?:ReactNode;showTags?:boolean}) {
  return <>
                    <TableCell role="cell"><div className="person-cell">
                      <CandidateAvatar name={candidate.name} />
                      <div className="min-w-0">
                        <Link to={href} className="candidate-name">{candidate.name}</Link>
                        <p>{candidate.experienceYears} {candidate.experienceYears === 1 ? "year" : "years"} of experience</p>
                        {context}
                        {showTags && candidate.tags.length > 0 && <div className="candidate-tags" role="group" aria-label="Tags">
                          {candidate.tags.map((tag, index) => <Badge key={index} variant="outline">{tag}</Badge>)}
                        </div>}
                      </div>
                    </div></TableCell>
                    <TableCell role="cell">
                      <span className="candidate-cell-label" aria-hidden="true">Work experience</span>
                      {candidate.recentWork.length > 0 ? <ul className="candidate-history">
                        {candidate.recentWork.map(({ company, role }) => <li key={company}>
                          <strong>{company}</strong>{role && <p>{role}</p>}
                        </li>)}
                      </ul> : <p>No work history listed</p>}
                    </TableCell>
                    <TableCell role="cell">
                      <span className="candidate-cell-label" aria-hidden="true">Education</span>
                      {candidate.education.length > 0 ? <ul className="candidate-history">
                        {candidate.education.map(({ school, field }, index) => <li key={index}>
                          {school && <strong>{school}</strong>}{field && <p>{field}</p>}
                        </li>)}
                      </ul> : <p>No education listed</p>}
                    </TableCell>
  </>;
}
