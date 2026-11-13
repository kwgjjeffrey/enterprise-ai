import { createContext, useContext } from "react";
import { pages } from "../../lib/pages/catalog";
import { accept, defaults, assertValue, queryFor, readParams } from "../../lib/pages/contract";
import { bindingRoute, fillRoute, matchView, viewRoute } from "../../lib/pages/routes";
import type { PageSchema } from "../../lib/pages/schema";

export type PageRequest = {
  asset_path: string; method: "apply_params" | "get_state"; params: Record<string, unknown>; view: string;
  target: { origin: string; route: string; handler: string; navigation?: Record<string, string> };
};
export type PageResult =
  | { ok: true; asset_path: string; view: string; params: object; state: object; result?: object }
  | { ok: false; error: { code: string; message: string } };
type Handler = (request: PageRequest) => Promise<PageResult> | PageResult;
export function describePage(pathname: string, search = "") {
  const matches = (pages as readonly PageSchema[]).flatMap(page => Object.entries(page.views).flatMap(([view, definition]) => {
    const params = matchView(page, view, pathname, search);
    return params ? [{ asset_path: page.asset_path, view, route: pathname, params,
      score: (definition.navigation?.panel ? 10000 : 0) + Object.keys(definition.navigation ?? {}).length * 1000 + (definition.mode === "form" ? 100 : 0) + viewRoute(page, view).split("/").filter(s => s && !s.startsWith(":")).length }] : [];
  })).sort((a, b) => b.score - a.score);
  const found = matches[0];
  return { asset_path: found?.asset_path ?? null, view: found?.view ?? null, route: pathname, params: found?.params ?? {} };
}
export const bindingKey = (asset: string, view: string, route: string) => asset + "#" + view + ":" + route;
export function pageError(code: string, message: string): PageResult { return { ok: false, error: { code, message } }; }
/** Dispatch within the originating tab. Asset, view, path identity and state are separate. */
export function createPageBridge(open: (url: string) => void) {
  const handlers = new Map<string, Handler>();
  let pending: { key: string; pathname: string; run: (handler: Handler) => void; cancel: () => void } | undefined;
  let busy = false;
  return {
    routeChanged(pathname: string) { if (pending && pending.pathname !== pathname) pending.cancel(); },
    register(key: string, handler: Handler) {
      handlers.set(key, handler);
      if (pending?.key === key) { const next = pending; pending = undefined; next.run(handler); }
      return () => { if (handlers.get(key) === handler) handlers.delete(key); };
    },
    invoke(request: PageRequest) {
      const page: PageSchema | undefined = pages.find(page => page.asset_path === request.asset_path);
      const view = page?.views[request.view];
      if (!page || !view || request.target?.origin !== window.location.origin ||
          request.target.handler !== page.invocation.handler || request.target.route !== viewRoute(page, request.view))
        return Promise.resolve(pageError("INVALID_TARGET", "The asset, view or invocation target is not registered in this application."));
      let pathname: string;
      let navigation: URLSearchParams;
      try {
        const { action, ...patch } = request.params;
        if (action !== undefined && (!view.actions || typeof action !== "string" || !Object.hasOwn(view.actions, action)))
          throw new Error("Unknown page action.");
        const source = matchView(page, request.view, window.location.pathname, window.location.search) ?? {};
        const checked = accept(view, defaults(view), patch);
        const values = { ...defaults(view), ...(Object.keys(source).length ? readParams(view,new URLSearchParams(window.location.search)) : {}), ...source,
          ...Object.fromEntries(Object.keys(patch).map(key => [key,checked[key]])) };
        for (const [name, value] of Object.entries(source)) if (view.params.properties[name] && !Object.hasOwn(patch, name) && value) assertValue(view.params.properties[name], value);
        for (const name of view.query ?? []) if (view.mode === "form" && view.params.required.includes(name) && view.params.properties[name].ui?.widget === "hidden" && !values[name])
          throw new Error("Missing page location parameter \"" + name + "\".");
        pathname = source && Object.keys(source).length && Object.entries(source).every(([key, value]) => !Object.hasOwn(patch,key) || patch[key] === value) ? window.location.pathname : fillRoute(viewRoute(page, request.view), values);
        navigation = queryFor(view, values);
        for (const [key, value] of Object.entries(view.navigation ?? {})) navigation.set(key, value);
      } catch (error) { return Promise.resolve(pageError("INVALID_PARAMS", (error as Error).message)); }
      if (busy) return Promise.resolve(pageError("PAGE_BUSY", "This tab is already processing a page action."));
      busy = true;
      return new Promise<PageResult>(resolve => {
        let settled = false;
        const finish = (result: PageResult) => {
          if (settled) return; settled = true; window.clearTimeout(timeout); pending = undefined; busy = false; resolve(result);
        };
        const timeout = window.setTimeout(() => finish(pageError("PAGE_TIMEOUT", "The page did not finish the operation in time. Read its state before retrying a write.")), 11000);
        const run = (handler: Handler) => { Promise.resolve().then(() => handler(request)).then(finish, error => finish(pageError("PAGE_ERROR", error instanceof Error ? error.message : "The page operation failed."))); };
        const key = bindingKey(page.asset_path, request.view, bindingRoute(view,pathname,navigation.toString()));
        const handler = handlers.get(key);
        if (handler) run(handler);
        else {
          pending = { key, pathname, run, cancel: () => finish(pageError("PAGE_CHANGED", "Navigation interrupted the page action.")) };
          try { open(pathname + (navigation.size ? "?" + navigation : "")); }
          catch { finish(pageError("PAGE_ERROR", "The requested view could not be opened.")); }
        }
      });
    },
  };
}
export const PageBridgeContext = createContext<ReturnType<typeof createPageBridge> | null>(null);
export const usePageBridge = () => useContext(PageBridgeContext);
