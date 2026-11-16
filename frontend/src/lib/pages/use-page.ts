import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useState } from "react";
import { accept, defaults, queryFor, readParams } from "./contract";
import { useViewBinding } from "./use-binding";
import { fillRoute, viewRoute } from "./routes";
import type { PageSchema, PageView, Params } from "./schema";
import {surface} from "./schema";
/** URL-backed filters and selectors, shared by manual input and Agent assignments. */
export function usePageParams<P extends PageSchema, K extends keyof P["views"] & string>(page: P, name: K) {
  const view = surface(page,name) as P["views"][K];
  const { search } = useLocation();
  const path = useParams();
  const navigate = useNavigate();
  const [revision, setRevision] = useState(0);
  const params = { ...readParams(view, new URLSearchParams(search)), ...Object.fromEntries(Object.entries(path).filter(([key]) => Object.hasOwn(view.params.properties, key))) } as Params<P["views"][K]>;
  const query = queryFor(view, params);
  function apply(next: URLSearchParams, replace = true) {
    setRevision(value => value + 1);
    if (next.toString() === query.toString()) return;
    const destination = new URLSearchParams(next);
    for (const [key, value] of Object.entries(view.navigation ?? {})) destination.set(key, value);
    navigate({ pathname: fillRoute(viewRoute(page, name), params), search: destination.toString(), hash: window.location.hash }, { replace });
  }
  return { view, params, query, apply, revision,
    change(patch: Record<string, unknown>) { apply(queryFor(view, accept(view, params, patch))); },
    reset() { apply(queryFor(view, defaults(view))); },
  };
}
export type PageControls = {
  view: PageView; params: Record<string, unknown>; query: URLSearchParams; revision: number;
  apply: (query: URLSearchParams) => void; change: (patch: Record<string, unknown>) => void; reset: () => void;
};
export function usePageObservation(page: PageSchema, name: string, controls: PageControls, loaded?: object, error?: string, options?: {
  enabled?: boolean; run?: (action: string) => Promise<object>;
}) {
  useViewBinding({ page, view: name, params: controls.params,
    patch: patch => accept(controls.view, controls.params as Params<PageView>, patch),
    apply: params => controls.apply(queryFor(controls.view, params as Params<PageView>)),
    loaded, error, ...options,
  });
}
