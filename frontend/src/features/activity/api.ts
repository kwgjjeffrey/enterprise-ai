export const activityKinds = [
  { value: "resume_evaluation", label: "Resume evaluation" },
  { value: "test", label: "Test" },
  { value: "interview_arrangement", label: "Interview arrangement" },
  { value: "interview", label: "Interview feedback" },
  { value: "offer", label: "Offer" },
] as const;

export const activityTabs = [
  { value: "resume_evaluation", label: "Resume evaluation" },
  { value: "test", label: "Test" },
  { value: "interview", label: "Interview" },
  { value: "offer", label: "Offer" },
] as const;
export type ActivityTab = typeof activityTabs[number]["value"];

export const recommendations = [
  { value: "strong_yes", label: "Strong yes" }, { value: "yes", label: "Yes" },
  { value: "mixed", label: "Mixed" }, { value: "no", label: "No" },
] as const;
export const testStatuses = [
  { value: "pending", label: "Pending" }, { value: "passed", label: "Passed" }, { value: "failed", label: "Failed" },
] as const;
export const arrangementStatuses = [
  { value: "scheduled", label: "Scheduled" }, { value: "cancelled", label: "Cancelled" },
] as const;
export const offerStatuses = [
  { value: "draft", label: "Draft" }, { value: "extended", label: "Extended" }, { value: "accepted", label: "Accepted" },
  { value: "declined", label: "Declined" }, { value: "withdrawn", label: "Withdrawn" },
] as const;

type Recommendation = typeof recommendations[number]["value"];
export type ActivityDetails =
  | { kind: "resume_evaluation"; reviewer: string; reviewerId?: string; reasons: string[]; outcome: Recommendation }
  | { kind: "test"; status: typeof testStatuses[number]["value"]; score: number | null }
  | { kind: "interview_arrangement"; interviewer: string; interviewerId?: string | null; scheduledAt: number; location: string;
      status: typeof arrangementStatuses[number]["value"] | "completed"; mode?: string; endsAt?: number | null; timeZone?: string; building?: string; floor?: string; meetingRoom?: string; minutes?: string }
  | { kind: "interview"; interviewer: string; interviewerId?: string | null; occurredAt: number; outcome: Recommendation }
  | { kind: "offer"; status: typeof offerStatuses[number]["value"]; terms: string };

export type Activity = ActivityDetails & {
  id: string; applicationId: string; title: string; notes: string; arrangementId: string | null; createdAt: number;
};
export type Arrangement = Extract<Activity, { kind: "interview_arrangement" }>;
export const optionLabel = (options: ReadonlyArray<{ value: string; label: string }>, value: string) =>
  options.find((option) => option.value === value)?.label ?? value;

export type PendingEvaluation = {
  id: string; assigneeId: string; assignee: string; assignedById: string; assignedBy: string; createdAt: number;
};
