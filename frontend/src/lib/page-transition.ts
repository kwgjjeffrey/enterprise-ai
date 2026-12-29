import { createContext, useContext } from "react";
import type { PageAccess } from "@/features/auth/AuthGate";
import { request } from "./api";

export function pageAccess(uri: string, signal?: AbortSignal) {
  return request<PageAccess>("/api/semantics/page-access?" + new URLSearchParams({ uri }), { signal }).then(
    (response) => ({ ...response, uri, checkedAt: performance.now() }),
  );
}

type Decision = PageAccess & { checkedAt?: number };

// A voluntary navigation can check the exact destination while the source
// stays interactive. Only an in-memory grant can authorize the next mount.
export function createPageTransition() {
  let grant: { ticket: string; decision: Decision } | undefined;
  let committed: Decision | undefined;
  const claimed = new WeakSet<Decision>();
  const issue = (decision: Decision) => () => {
    const ticket = crypto.randomUUID();
    grant = { ticket, decision };
    return ticket;
  };
  return {
    async prepare(uri: string, signal?: AbortSignal) {
      const decision = await pageAccess(uri, signal);
      if (!decision.allowed || decision.error)
        throw new Error(decision.error || "This page is not available to your account.");
      return issue(decision);
    },
    read(uri: string, ticket: unknown) {
      return grant && grant.ticket === ticket && grant.decision.uri === uri ? grant.decision : undefined;
    },
    commit(decision?: Decision) {
      grant = undefined;
      committed = decision?.allowed && !decision.error ? decision : undefined;
    },
    // A direct landing and a prepared navigation both pass the page gate.
    // A reused decision cannot be claimed a second time, even after eviction.
    takeVisit(uri: string) {
      if (!committed || committed.uri !== uri || claimed.has(committed)) return;
      claimed.add(committed);
      // An initial session decision dates from the original browser navigation.
      return { prepare: issue(committed), checkedAt: committed.checkedAt ?? 0 };
    },
  };
}

export const PageTransition = createContext<ReturnType<typeof createPageTransition> | null>(null);
export function usePageTransition() {
  const transition = useContext(PageTransition);
  if (!transition) throw new Error("Missing page navigation.");
  return transition;
}
