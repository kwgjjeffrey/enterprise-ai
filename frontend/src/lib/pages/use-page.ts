import { useLocation, useNavigate } from "react-router-dom";
import { useState } from "react";
import { useAssetPageBridge } from "../../features/chat/use-asset-page";
import { accept, defaults, provide, queryFor, readParams } from "./contract";
import type { PageSchema, PageView, Params } from "./schema";

/** One URL-backed state controller for normal controls and realtime page requests. */
export function usePageParams<P extends PageSchema, K extends keyof P["views"] & string>(page: P, name: K) {
  const view = page.views[name] as P["views"][K];
  const { search } = useLocation();
  const navigate = useNavigate();
  const [revision, setRevision] = useState(0);
  const params = readParams(view, new URLSearchParams(search));
  const query = queryFor(view, params);
  function apply(next: URLSearchParams, replace = true) {
    // Even a no-op Agent assignment supersedes an unfinished search draft.
    setRevision((value) => value + 1);
    navigate({ pathname: page.invocation.route, search: next.toString(), hash: window.location.hash }, { replace });
  }
  return {
    view, params, query, apply, revision,
    change(patch: Record<string, unknown>) { apply(queryFor(view, accept(view, params, patch))); },
    reset() { apply(queryFor(view, defaults(view))); },
  };
}

export type PageControls = {
  view: PageView; params: Record<string, unknown>; query: URLSearchParams;
  revision: number;
  apply: (query: URLSearchParams) => void;
  change: (patch: Record<string, unknown>) => void;
  reset: () => void;
};

export function usePageObservation(page: PageSchema, name: string, controls: PageControls, loaded?: object, error?: string) {
  let state: object | undefined;
  let contractError: string | undefined;
  if (loaded) {
    try { state = provide(controls.view, loaded); }
    catch (failure) { contractError = `Page output does not match its schema: ${(failure as Error).message}`; }
  }
  useAssetPageBridge({
    asset: page, handler: page.invocation.handler, view: name,
    params: controls.params, query: controls.query, state, error: error ?? contractError,
    patch: (patch) => queryFor(controls.view, accept(controls.view, controls.params as Params<PageView>, patch)),
    apply: controls.apply,
  });
}
