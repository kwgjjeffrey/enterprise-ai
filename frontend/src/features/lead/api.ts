export const leadStatuses = [{ value: "open", label: "Open" }, { value: "converted", label: "Converted" }] as const;

export type LeadSummary = {
  ownerId:string|null;
  email: string; phoneE164: string | null; resume: import("../talent/api").TalentDetail["resume"];
  id: string; name: string; headline: string; company: string; location: string; source: string;
  convertedTalentId: string | null; convertedAt: number | null;
};

type Note = { id: string; author: string; body: string; createdAt: number };
export type LeadNote = Note & { updatedAt: number };
export type TalentNote = Note & { sourceLeadId: string | null; sourceCreatedAt: number | null };
export type Lead = LeadSummary & { email: string; phoneE164: string | null; notes: LeadNote[] };
