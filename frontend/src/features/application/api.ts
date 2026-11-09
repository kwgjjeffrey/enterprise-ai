export const stages = [
  { value: "applied", label: "Applied" },
  { value: "screening", label: "Screening" },
  { value: "assessment", label: "Assessment" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
  { value: "hired", label: "Hired" },
  { value: "rejected", label: "Rejected" },
  { value: "withdrawn", label: "Withdrawn" },
] as const;

export type Stage = typeof stages[number]["value"];
export type ApplicationSummary = {
  id: string; talentId: string; talentName: string; jobId: string; jobTitle: string;
  stage: Stage; updatedAt: number;
};
export type Application = ApplicationSummary & {
  stageHistory: { id: number; fromStage: Stage | null; toStage: Stage; changedAt: number }[];
};
export const stageLabel = (stage: Stage) => stages.find(({ value }) => value === stage)?.label ?? stage;
export const applicationPath = (talentId: string, applicationId: string) => `/talent/${talentId}/applications/${applicationId}`;
