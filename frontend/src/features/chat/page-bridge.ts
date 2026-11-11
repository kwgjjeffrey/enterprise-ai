import { createContext, useContext } from "react";

export type PageRequest = {
  asset_path: string;
  method: "apply_params" | "get_state";
  params: Record<string, unknown>;
};

export type PageResult =
  | { ok: true; asset_path: string; view: string; params: object; state: object }
  | { ok: false; error: { code: string; message: string } };

type Handler = (request: PageRequest) => Promise<PageResult> | PageResult;

export function pageError(code: string, message: string): PageResult {
  return { ok: false, error: { code, message } };
}

export function createPageBridge() {
  const handlers = new Map<string, Handler>();
  return {
    register(asset: string, handler: Handler) {
      handlers.set(asset, handler);
      return () => { handlers.delete(asset); };
    },
    invoke(request: PageRequest) {
      const handler = request.asset_path === "@current" && handlers.size === 1
        ? handlers.values().next().value
        : handlers.get(request.asset_path);
      return handler?.(request)
        ?? pageError("PAGE_NOT_ACTIVE", "Open the requested page in the tab where you started the chat.");
    },
  };
}

export const PageBridgeContext = createContext<ReturnType<typeof createPageBridge> | null>(null);
export function usePageBridge() {
  return useContext(PageBridgeContext);
}
