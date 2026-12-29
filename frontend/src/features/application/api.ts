export const stages = [
  { value: "screening", label: "Screening" },
  { value: "assessment", label: "Assessment" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
  { value: "hired", label: "Hired" },
] as const;

export type Stage = typeof stages[number]["value"];
export type ApplicationSummary = {
  id: string; talentId: string; talentName: string; jobId: string; jobTitle: string; department:string;
  channelSource: import("@/components/omni/channel-source").ChannelSourceRef|null;
  stage: Stage; status: "active" | "archived"; archiveReasons: string[]; updatedAt: number;
};
export type Application = ApplicationSummary & {
  stageHistory: { id: number; fromStage: string | null; toStage: string; changedAt: number }[];
};
export const stageLabel = (stage: Stage) => stages.find(({ value }) => value === stage)?.label ?? stage;
export const applicationPath = (talentId: string, applicationId: string) => `/recruitment/applications/${applicationId}/talent/${talentId}`;

export type ApplicationListItem = ApplicationSummary & { candidate: import("../talent/api").TalentSummary };
export type JobPipeline = { jobId: string; jobTitle: string; department: string; jobStatus: string; active: number; archived: number; stages: Record<Stage, number> };
export type PipelineCounts = Pick<JobPipeline, "active" | "archived" | "stages">;
export const emptyPipeline = (): PipelineCounts => ({ active: 0, archived: 0, stages: {screening:0,assessment:0,interview:0,offer:0,hired:0} });
export function totalPipeline(jobs: JobPipeline[]): PipelineCounts {
  return jobs.reduce((total, job) => { total.active += job.active; total.archived += job.archived; for (const {value} of stages) total.stages[value] += job.stages[value]; return total; }, emptyPipeline());
}
export function pipelineItems(counts: PipelineCounts) {
  return [{value:"all_active",label:"All Active",count:counts.active}, ...stages.map(item=>({...item,count:counts.stages[item.value]})), {value:"archived",label:"Archived",count:counts.archived}];
}
export function applicationListPath(jobId: string, filter = "all_active") {
  const query = new URLSearchParams({jobId});
  if (filter === "archived") query.set("status","archived");
  else if (filter !== "all_active") query.set("stage",filter);
  return "/recruitment/applications?" + query;
}

export type ActivityCounts=Record<import("../activity/api").ActivityTab,number>;
