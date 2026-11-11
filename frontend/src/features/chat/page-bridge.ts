import { createContext, useContext } from "react";
import talent from "../talent/page-semantics.json";
import jobs from "../job/page-semantics.json";

export type PageRequest = {
  asset_path: string;
  method: "apply_params" | "get_state";
  params: Record<string, unknown>;
};

export type PageResult =
  | { ok: true; asset_path: string; view: string; params: object; state: object }
  | { ok: false; error: { code: string; message: string } };

type Handler = (request: PageRequest) => Promise<PageResult> | PageResult;

// Asset definitions are available even when their pages are not mounted.
const assets = new Map([talent, jobs].map((asset) => [asset.asset_path, asset]));
type Parameter = { type: string; minimum?: number; maximum?: number; enum?: string[]; maxLength?: number };

export function describePage(pathname: string) {
  const asset = [...assets.values()].find((asset) => asset.views.list.route === pathname);
  return { asset_path: asset?.asset_path ?? null, view: asset?.default_view ?? null, route: pathname };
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
      const asset = assets.get(request.asset_path);
      if (!asset) return Promise.resolve(pageError("UNKNOWN_ASSET", "The requested page asset is not available."));
      if (busy) return Promise.resolve(pageError("PAGE_BUSY", "This tab is already processing a page action."));
      const target = asset.views.list;
      const { view, ...params } = request.params;
      if (view !== undefined && view !== asset.default_view)
        return Promise.resolve(pageError("UNKNOWN_VIEW", "The requested asset does not provide that view."));
      for (const [name, value] of Object.entries(params)) {
        const definitions: Record<string, Parameter> = target.params;
        const schema = Object.hasOwn(definitions, name) ? definitions[name] : undefined;
        if (!schema) return Promise.resolve(pageError("INVALID_PARAMS", `Unknown page parameter "${name}".`));
        if (value === null || value === "") continue;
        if (schema.type === "integer"
          ? typeof value !== "number" || !Number.isInteger(value) || value < (schema.minimum ?? 0) || value > (schema.maximum ?? 0)
          : typeof value !== "string" || (schema.enum ? !schema.enum.includes(value) : value.length > (schema.maxLength ?? 0)))
          return Promise.resolve(pageError("INVALID_PARAMS", `Invalid page parameter "${name}".`));
      }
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
        const handler = handlers.get(request.asset_path);
        if (handler) run(handler);
        else {
          pending = { asset: request.asset_path, route: target.route, run,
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
