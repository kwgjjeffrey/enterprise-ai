import { createContext, useContext } from "react";
// Generated from application YAML; do not duplicate asset identities in runtime code.
import pageAssets from "../../generated/page-assets.json";

export type PageRequest = {
  asset_path: string;
  method: "apply_params" | "get_state";
  params: Record<string, unknown>;
  view: string;
  target: { origin: string; route: string; handler: string };
};

export type PageResult =
  | { ok: true; asset_path: string; view: string; params: object; state: object }
  | { ok: false; error: { code: string; message: string } };

type Handler = (request: PageRequest) => Promise<PageResult> | PageResult;

// Page identity comes from the invocation service. UI modules own only their handlers.
const localPages = new Map(Object.values(pageAssets).map(page => [
  page.views[page.default_view as keyof typeof page.views].route,
  {asset_path:page.asset_path,view:page.default_view,handler:page.handler},
]));

export function describePage(pathname: string) {
  const page=localPages.get(pathname);
  return {asset_path:page?.asset_path??null,view:page?.view??null,route:pathname};
}

export function pageError(code: string, message: string): PageResult {
  return { ok: false, error: { code, message } };
}

export function createPageBridge(open: (route: string) => void) {
  const handlers = new Map<string, Handler>();
  let pending: { asset: string; route: string; run: (handler: Handler) => void; cancel: () => void } | undefined;
  let busy = false;
  return {
    routeChanged(route: string) {
      if (pending && pending.route !== route) pending.cancel();
    },
    register(asset: string, handler: Handler) {
      handlers.set(asset, handler);
      if (pending?.asset === asset) {
        const next = pending;
        pending = undefined;
        next.run(handler);
      }
      return () => { if (handlers.get(asset) === handler) handlers.delete(asset); };
    },
    invoke(request: PageRequest) {
      const target=request.target;
      if (!target || target.origin !== window.location.origin || !localPages.has(target.route))
        return Promise.resolve(pageError("INVALID_TARGET","The requested page target is not registered in this application."));
      if (!request.asset_path || localPages.get(target.route)?.handler !== target.handler)
        return Promise.resolve(pageError("UNKNOWN_HANDLER","The target page handler is unavailable."));
      if (busy) return Promise.resolve(pageError("PAGE_BUSY", "This tab is already processing a page action."));
      busy = true;
      return new Promise<PageResult>((resolve) => {
        let settled = false;
        const finish = (result: PageResult) => {
          if (settled) return;
          settled = true;
          window.clearTimeout(timeout);
          pending = undefined;
          busy = false;
          resolve(result);
        };
        const timeout = window.setTimeout(() => finish(pageError("PAGE_TIMEOUT", "The target page did not load in time.")), 9000);
        const run = (handler: Handler) => {
          Promise.resolve().then(() => handler(request))
            .then(finish, () => finish(pageError("PAGE_ERROR", "The target page could not handle the request.")));
        };
        const handler = handlers.get(target.handler);
        if (handler) run(handler);
        else {
          pending = { asset: target.handler, route: target.route, run,
            cancel: () => finish(pageError("PAGE_CHANGED", "Navigation interrupted the page action.")),
          };
          try { open(target.route); }
          catch { finish(pageError("PAGE_ERROR", "The target page could not be opened.")); }
        }
      });
    },
  };
}

export const PageBridgeContext = createContext<ReturnType<typeof createPageBridge> | null>(null);
export function usePageBridge() {
  return useContext(PageBridgeContext);
}
