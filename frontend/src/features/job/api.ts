export const jobStatuses = [
  { value: "draft", label: "Draft" },
  { value: "open", label: "Open" },
  { value: "closed", label: "Closed" },
] as const;

export type JobSummary = {
  id: string;
  title: string;
  department: string;
  location: string;
  employmentType: string;
  status: typeof jobStatuses[number]["value"];
};

export type Job = JobSummary & { description: string; requirements: string };
export const jobStatusLabel = (status: string) => jobStatuses.find(({ value }) => value === status)?.label ?? status;
