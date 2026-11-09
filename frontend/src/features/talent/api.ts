import { useEffect, useState } from "react";
import type { Availability } from "./page-contract";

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
    education: { school: string; degree: string; field: string; graduationYear: number }[];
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

type Result<T> = { key: string; data?: T; error?: string; status?: number };

export function useApi<T>(path: string) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [attempt, setAttempt] = useState(0);
  const key = path + "#" + attempt;

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(path, { signal: controller.signal });
        if (!response.ok) {
          const body = await response.json().catch(() => null);
          if (!controller.signal.aborted) setResult({
            key, status: response.status,
            error: body?.message ?? "Something went wrong while loading this page.",
          });
          return;
        }
        const data = await response.json() as T;
        if (!controller.signal.aborted) setResult({ key, data });
      } catch {
        if (!controller.signal.aborted) setResult({ key, error: "Could not reach the ATS service." });
      }
    }
    void load();
    return () => controller.abort();
  }, [path, key]);

  return {
    data: result?.key === key ? result.data : undefined,
    error: result?.key === key ? result.error : undefined,
    status: result?.key === key ? result.status : undefined,
    loading: result?.key !== key,
    retry: () => setAttempt((value) => value + 1),
  };
}
