import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { bindingKey, pageError, usePageBridge, type PageInvocation, type PageRequest, type PageResult } from "../../features/chat/page-bridge";
import { observe, assertValue } from "./contract";
import type { PageSchema } from "./schema";
import {surface,ownerView} from "./schema";
import { bindingRoute } from "./routes";
export type ScopedBinding = (handle: (request: PageRequest, signal: AbortSignal) => PageResult | Promise<PageResult>) => () => void;
type Pending = { invocation: PageInvocation; from: string; expected: string; action?: string; running?: boolean; resolve: (result: PageResult) => void };
/** Shared accept/provide lifecycle for URL state and controlled form drafts. */
export function useViewBinding({ page, view:name, params, patch, apply, restoreDraft, loaded, error, run, enabled = true, scoped }: {
  page: PageSchema; view: string; params: Record<string, unknown>;
  patch: (patch: Record<string, unknown>, invocation?: PageInvocation) => Record<string, unknown>;
  apply: (params: Record<string, unknown>) => void;
  restoreDraft?: (applied: Record<string, unknown>, previous: Record<string, unknown>) => void;
  loaded?: object | (() => object | undefined); error?: string; run?: (action: string, invocation: PageInvocation) => Promise<object>; enabled?: boolean; scoped?: ScopedBinding;
}) {
  const bridge = usePageBridge();
  const { pathname, search } = useLocation();
  const view = surface(page,name);
  const route = bindingRoute(view, pathname, search);
  const key = JSON.stringify(params);
  const pending = useRef<Pending | null>(null);
  const [request, setRequest] = useState<Pending | null>(null);
  const finish = (result: PageResult) => { const p = pending.current; if (p) { pending.current = null; p.resolve(result); } };
  const handle = useEffectEvent((message: PageRequest, waiting?: AbortSignal) => {
    if (waiting?.aborted) return pageError("PAGE_TIMEOUT", "The page request expired.");
    if (pending.current) return pageError("PAGE_BUSY", "This view is processing another request.");
    if (message.asset_path !== page.asset_path || (message.editor??message.view) !== name) return pageError("UNKNOWN_VIEW", "The request does not match the active view.");
    const { action:requestedAction, submit, ...values } = message.params;
    const action=message.method==='get_state'?undefined:message.editor?(submit===false?undefined:"save"):requestedAction;
    let next: Record<string, unknown>;
    try {
      if (action !== undefined && (typeof action !== "string" || !view.actions?.[action] || !run)) throw new Error("This action is unavailable.");
      next = message.method === "get_state" ? params : patch(values, message.invocation ?? {});
    } catch (failure) { return pageError("INVALID_PARAMS", (failure as Error).message); }
    return new Promise<PageResult>(resolve => {
      // Waiting for editor state can outlive the bridge deadline. Never
      // dispatch a pending action after the caller received a timeout.
      const expire = () => {
        if (pending.current !== value || value.running) return;
        if (message.method === "apply_params") restoreDraft?.(next, params);
        finish(pageError("PAGE_TIMEOUT", "The page request expired before execution."));
      };
      const value: Pending = {
        invocation: message.invocation ?? {},
        from: key,
        expected: JSON.stringify(next),
        action: action as string | undefined,
        resolve(result) {
          waiting?.removeEventListener("abort", expire);
          // A rejected nested submission must not leave its incoming patch
          // in the editor as an unsaved human draft.
          if (scoped && !result.ok && value.running) restoreDraft?.(next, params);
          resolve(result);
        },
      };
      pending.current = value;
      waiting?.addEventListener("abort", expire, { once: true });
      setRequest(value);
      if (message.method === "apply_params") apply(next);
    });
  });
  useEffect(() => {
    if (!enabled) return;
    if (scoped) return scoped((message, signal) => handle(message, signal));
    return bridge?.register(bindingKey(page.asset_path, name, route), (message, waiting) => handle(message, waiting));
  }, [bridge, page, name, route, enabled, scoped]);
  useEffect(() => () => {
    // A save can legitimately navigate after committing. Its own promise supplies the result.
    if (!pending.current?.running) finish(pageError("PAGE_NOT_ACTIVE", "The view was closed before it could reply."));
  }, [page, name, route, enabled]);
  useEffect(() => {
    if (!request || pending.current !== request || request.running) return;
    if (key !== request.expected) { if (key !== request.from) finish(pageError("PAGE_CHANGED", "The page values changed during the request.")); return; }
    if (error) { finish(pageError("LOAD_FAILED", error)); return; }
    const observed = typeof loaded === "function" ? loaded() : loaded;
    if (!observed) return;
    let observation:ReturnType<typeof observe>;
    try { observation = observe(page,name,observed); } catch (failure) { finish(pageError("INVALID_OUTPUT", (failure as Error).message)); return; }
    if (!request.action) { finish({ ok: true, asset_path: page.asset_path, view: ownerView(page,name), ...(page.editors?.[name]?{action:name}:{}), params,phase:"observed",...observation }); return; }
    request.running = true;
    void run!(request.action, request.invocation).then(result => {
      assertValue(view.actions![request.action!].returns, result);
      finish({ ok: true, asset_path: page.asset_path, view: ownerView(page,name), ...(page.editors?.[name]?{action:name}:{}), params,phase:"executed",result });
    }).catch(failure => finish(pageError("ACTION_FAILED", failure instanceof Error ? failure.message : "The operation failed.")));
  }, [request, key, loaded, error, params, page, name, run, view]);
}
