import type { LeadSummary } from "./api";
/** One visible cell value, shared by the grid and its page observation. */
export function leadResumePreview(resume:LeadSummary["resume"]) {
  return resume.summary||`${resume.experience.length} roles · ${resume.skills.filter(Boolean).length} skills`;
}
