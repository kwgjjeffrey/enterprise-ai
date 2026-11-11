import { useEffect, useEffectEvent, useRef, useState } from "react";
import { pageError, usePageBridge, type PageRequest, type PageResult } from "../chat/page-bridge";
import { listQuery, patchListQuery, readListParams } from "./page-contract";
import semantics from "./page-semantics.json";
import type { TalentPage } from "./api";

type Pending = {
  from: string;
  expected: string;
  resolve: (result: PageResult) => void;
  timeout: number;
};

export function useTalentPageBridge({
  filters, data, error, apply,
}: {
  filters: ReturnType<typeof readListParams>;
  data?: TalentPage;
  error?: string;
  apply: (query: URLSearchParams) => void;
}) {
  const bridge = usePageBridge();
  const pending = useRef<Pending | null>(null);
  const [request, setRequest] = useState<Pending | null>(null);
  const current = listQuery(filters).toString();

  function finish(result: PageResult) {
    const action = pending.current;
    if (!action) return;
    window.clearTimeout(action.timeout);
    pending.current = null;
    action.resolve(result);
  }

  const handle = useEffectEvent((action: PageRequest) => {
    if (pending.current) return pageError("PAGE_BUSY", "The page is already processing a request.");
    let query = new URLSearchParams(current);
    if (action.method === "apply_params") {
      try {
        const { view, ...patch } = action.params;
        if (view !== undefined && view !== semantics.default_view)
          return pageError("UNKNOWN_VIEW", "The current page does not provide the requested view.");
        query = patchListQuery(filters, patch);
      } catch (error) {
        return pageError("INVALID_PARAMS", error instanceof Error ? error.message : "Invalid filters.");
      }
    }

    return new Promise<PageResult>((resolve) => {
      const next = {
        from: current,
        expected: query.toString(),
        resolve,
        timeout: window.setTimeout(() => finish(pageError("PAGE_TIMEOUT", "The page did not load in time.")), 8000),
      };
      pending.current = next;
      setRequest(next);
      if (action.method === "apply_params") apply(query);
    });
  });

  useEffect(() => {
    const unregister = bridge?.register(semantics.asset_path, (action) => handle(action));
    return () => {
      unregister?.();
      finish(pageError("PAGE_NOT_ACTIVE", "The Talent list was closed before it could reply."));
    };
  }, [bridge]);

  useEffect(() => {
    if (!request || pending.current !== request) return;
    if (current !== request.expected) {
      if (current !== request.from) finish(pageError("PAGE_CHANGED", "The filters changed before the page could reply."));
      return;
    }
    if (error) finish(pageError("LOAD_FAILED", error));
    if (data) finish({
      ok: true,
      asset_path: semantics.asset_path,
      view: semantics.default_view,
      params: filters,
      state: { total: data.total, page: data.page, visibleCount: data.items.length },
    });
  }, [request, current, filters, data, error]);
}
