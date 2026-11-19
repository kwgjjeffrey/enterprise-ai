export { useApi } from "@/lib/api";
import type { Availability } from "./schema";

interface TalentFields {
  id: string;
  name: string;
  headline: string;
  company: string;
  location: string;
  experienceYears: number;
  availability: Availability;
  tags: string[];
}

export interface TalentSummary extends TalentFields {
  skills: string[];
  recentWork: { company: string; role: string }[];
  education: { school: string; field: string }[];
}

export interface TalentDetail extends TalentFields {
  phoneE164: string;
  email: string | null;
  resume: {
    summary: string;
    skills: string[];
    experience: { role: string; company: string; start: string; end: string | null; description: string }[];
    education: { school: string; degree: string; field: string; graduationYear: number; start?:string|null; end?:string|null; description?:string }[];
    projects?: { name:string; description:string; achievements:string; start:string|null; end:string|null }[];
  };
}

export interface TalentPage {
  items: TalentSummary[];
  total: number;
  page: number;
  pageSize: number;
}

export interface TalentFacets {
  locations: string[];
  total: number;
  open: number;
  inConversation: number;
}
