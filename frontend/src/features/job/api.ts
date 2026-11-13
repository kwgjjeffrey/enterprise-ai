import type { JobStatus } from "./schema";
import { jobStatuses } from "./schema";
export { jobStatuses };

export type JobSummary = {
  id: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  status: JobStatus;
};

export type Job = JobSummary & { description: string; requirements: string };
export const jobStatusLabel = (status: string) => jobStatuses.find(({ value }) => value === status)?.label ?? status;
