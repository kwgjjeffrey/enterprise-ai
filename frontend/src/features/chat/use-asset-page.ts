import { useEffect, useEffectEvent, useRef, useState } from "react";
import { pageError, usePageBridge, type PageRequest, type PageResult } from "./page-bridge";

type Pending = {
  from: string;
  expected: string;
  resolve: (result: PageResult) => void;
  timeout: number;
};

export function useAssetPageBridge({
  asset, handler, params, query, state, error, patch, apply,
}: {
  asset: { asset_path: string; default_view: string };
  handler?: string;
  params: object;
  query: URLSearchParams;
  state?: object;
  error?: string;
  patch: (values: Record<string, unknown>) => URLSearchParams;
  apply: (query: URLSearchParams) => void;
}) {
  const bridge = usePageBridge();
  const pending = useRef<Pending | null>(null);
  const [request, setRequest] = useState<Pending | null>(null);
  const current = query.toString();

  function finish(result: PageResult) {
    const action = pending.current;
    if (!action) return;
    window.clearTimeout(action.timeout);
    pending.current = null;
    action.resolve(result);
  }

  const handle = useEffectEvent((action: PageRequest) => {
    if (pending.current) return pageError("PAGE_BUSY", "The page is already processing a request.");
    let nextQuery = new URLSearchParams(current);
    if (action.method === "apply_params") {
      try {
        const { view, ...values } = action.params;
        if (view !== undefined && view !== asset.default_view)
          return pageError("UNKNOWN_VIEW", "The current page does not provide the requested view.");
        nextQuery = patch(values);
      } catch (error) {
        return pageError("INVALID_PARAMS", error instanceof Error ? error.message : "Invalid filters.");
      }
    }

    return new Promise<PageResult>((resolve) => {
      const next = {
        from: current,
        expected: nextQuery.toString(),
        resolve,
        timeout: window.setTimeout(() => finish(pageError("PAGE_TIMEOUT", "The page did not load in time.")), 8000),
      };
      pending.current = next;
      setRequest(next);
      if (action.method === "apply_params") apply(nextQuery);
    });
  });

  useEffect(() => {
    const unregister = bridge?.register(handler ?? asset.asset_path, (action) => handle(action));
    return () => {
      unregister?.();
      finish(pageError("PAGE_NOT_ACTIVE", "The target page was closed before it could reply."));
    };
  }, [bridge, asset.asset_path, handler]);

  useEffect(() => {
    if (!request || pending.current !== request) return;
    if (current !== request.expected) {
      if (current !== request.from) finish(pageError("PAGE_CHANGED", "The filters changed before the page could reply."));
      return;
    }
    if (error) finish(pageError("LOAD_FAILED", error));
    if (state) finish({
      ok: true,
      asset_path: asset.asset_path,
      view: asset.default_view,
      params,
      state,
    });
  }, [request, current, params, state, error]);
}
