import { useEffect, useRef, useState } from "react";
import { useLocation, useParams } from "react-router-dom";
import { accept, assertSubmission, assertValue, defaults } from "./contract";
import { useViewBinding, type ScopedBinding } from "./use-binding";
import type { PageSchema, PageView, Params } from "./schema";
import {surface} from "./schema";
import { describePage, type PageInvocation } from "../../features/chat/page-bridge";
/** A contained editor belongs to its own record. It never registers itself as
 * the current browser page or inherits the containing page's id or query. */
export type EmbeddedForm = {
  id: string;
  presentation: "preview" | "expanded";
  bind: ScopedBinding;
  busy: boolean;
  validate?: () => void;
};
export type PageActions = Record<string, (values: Record<string, unknown>, invocation?: PageInvocation) => Promise<object>>;
export function usePageForm({ page, view: name, initial = {}, ready = true, error, actions, loaded, enabled = true, options, preparePatch, queued, embedded }: {
  page: PageSchema; view: string; initial?: Record<string, unknown>; ready?: boolean; error?: string;
  actions: PageActions; loaded?: object | (() => object | undefined); enabled?: boolean;
  options?: () => Record<string, ReadonlyArray<{value:string;label:string}>>;
  /** Business-dependent defaults are applied identically to controls and Agent patches. */
  preparePatch?: (patch: Record<string, unknown>, current: Record<string, unknown>, invocation?: PageInvocation) => Record<string, unknown>;
  /** Human submissions with their own ordered queue, per-item errors and retry UI.
   * The action still validates a real receipt. Agent invocations always await it exclusively. */
  queued?: readonly string[];
  embedded?: EmbeddedForm;
}) {
  const view = surface(page,name);
  const params = useParams();
  const path: Record<string, string | undefined> = embedded ? { id: embedded.id } : params;
  const location = useLocation();
  const active = describePage(location.pathname, location.search);
  const context = new URLSearchParams(embedded ? "" : location.search);
  const contextKey = (view.query ?? []).map(key => key + "=" + (context.get(key) ?? "")).join("&");
  const identity = page.asset_path + "#" + name + ":" + (embedded?.id ?? location.pathname) + "?" + contextKey;
  const select = (input: Record<string, unknown>) => Object.fromEntries(Object.entries(input).filter(([key]) => Object.hasOwn(view.params.properties, key)));
  const makeInitial = () => accept(view, defaults(view), select({ ...initial, ...Object.fromEntries((view.query ?? []).map(key => [key, context.get(key) ?? view.params.properties[key].default])), ...path, applicationId:path.applicationId??context.get("applicationId")??initial.applicationId??"" }));
  const [draft, setDraft] = useState(() => ({ identity: ready ? identity : "", values: makeInitial() }));
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState("");
  const lock = useRef(false);
  const latest = useRef({ view, values: draft.values, actions, ready, preparePatch });
  latest.current = { view, values: draft.values, actions, ready, preparePatch };
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (ready && draft.identity !== identity) setDraft({ identity, values: makeInitial() });
  });
  const values = draft.values;
  const available = ready && draft.identity === identity;
  const patchValues = (patch: Record<string, unknown>, invocation?: PageInvocation) => {
    const current = latest.current;
    return accept(current.view, current.values as Params<PageView>, current.preparePatch?.(patch, current.values, invocation) ?? patch);
  };
  const change = (patch: Record<string, unknown>) => {
    try { const next = patchValues(patch); setDraft({ identity, values: next }); setFailure(""); }
    catch (failure) { setFailure((failure as Error).message); }
  };
  async function run(name: string, patch?: Record<string, unknown>, invocation?: PageInvocation) {
    const current = latest.current;
    if (patch) { current.values = patchValues(patch); setDraft({identity,values:current.values}); }
    if (!current.ready || error) throw new Error(error ?? "The form is not ready.");
    if (lock.current) throw new Error("An operation is already in progress.");
    if (!current.view.actions?.[name] || !current.actions[name]) throw new Error("This page action is unavailable.");
    const background = !invocation && queued?.includes(name);
    if (!background) { lock.current = true; setPending(true); }
    setFailure("");
    try {
      if (embedded && invocation) embedded.validate?.();
      if (name === "save") assertSubmission(current.view, current.values);
      const result = await current.actions[name](current.values, invocation);
      assertValue(current.view.actions[name].returns, result);
      return result;
    } catch (failure) {
      const cancelled = failure instanceof DOMException && failure.name === "AbortError";
      if (!background && !cancelled && mounted.current) setFailure((failure as Error).message);
      throw failure;
    }
    finally { if (!background) { lock.current = false; if (mounted.current) setPending(false); } }
  }
  useViewBinding({ page, view: name, params: values,
    patch: patchValues,
    apply: params => { setDraft({ identity, values: params }); setFailure(""); },
    restoreDraft: (applied, previous) => {
      // A newer edit or another page owns its own draft.
      setDraft(current => current.identity === identity && current.values === applied
        ? { identity, values: previous } : current);
    },
    loaded: () => {
      if (!available) return undefined;
      const observed = typeof loaded === "function" ? loaded() : loaded;
      if (loaded !== undefined && observed === undefined) return undefined;
      return { values, pending, error: failure, options: options?.() ?? {}, ...observed };
    }, error, run: (action, invocation) => run(action, undefined, invocation),
    scoped: embedded?.bind,
    enabled: enabled && (!!embedded || (active.asset_path === page.asset_path && (active.editor??active.view) === name)) && (draft.identity === identity || Boolean(error)),
  });
  return { view, values, change, pending, error: failure || error || "", ready: available, run, getOptions: () => options?.() ?? {},
    invoke: (name = "save") => { void run(name).catch(() => {}); },
  };
}
export type FormController = ReturnType<typeof usePageForm>;
