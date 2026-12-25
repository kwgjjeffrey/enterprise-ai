import { createContext, useContext } from "react";
import type { PageAccess } from "@/features/auth/AuthGate";
import { request } from "./api";

export function pageAccess(uri: string, signal?: AbortSignal) {
  return request<PageAccess>("/api/semantics/page-access?" + new URLSearchParams({ uri }), { signal }).then(
    (response) => ({ ...response, uri }),
  );
}

// A voluntary navigation can check the exact destination while the source
// stays interactive. Only an in-memory grant can authorize the next mount.
export function createPageTransition() {
  let grant: { ticket: string; decision: PageAccess } | undefined;
  return {
    async prepare(uri: string, signal?: AbortSignal) {
      const decision = await pageAccess(uri, signal);
      if (!decision.allowed || decision.error)
        throw new Error(decision.error || "This page is not available to your account.");
      return () => {
        const ticket = crypto.randomUUID();
        grant = { ticket, decision };
        return ticket;
      };
    },
    read(uri: string, ticket: unknown) {
      return grant && grant.ticket === ticket && grant.decision.uri === uri ? grant.decision : undefined;
    },
    clear() {
      grant = undefined;
    },
  };
}

export const PageTransition = createContext<ReturnType<typeof createPageTransition> | null>(null);
export function usePageTransition() {
  const transition = useContext(PageTransition);
  if (!transition) throw new Error("Missing page navigation.");
  return transition;
}
