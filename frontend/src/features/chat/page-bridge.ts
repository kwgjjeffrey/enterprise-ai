import { createContext, useContext } from "react";
import { pages, publicPageTarget } from "../../lib/pages/catalog";
import {publicTargets,publicParameters,publicObservationSchema} from "../../lib/pages/publication";
import { accept, defaults, assertValue, queryFor, readParams, provide } from "../../lib/pages/contract";
import { bindingRoute, fillRoute, matchView, viewRoute } from "../../lib/pages/routes";
import type { PageSchema } from "../../lib/pages/schema";
import {surface,surfaceEntries,ownerView} from "../../lib/pages/schema";

// Runtime provenance is never an editable page parameter. The receiving chat
// connection supplies it out of band. Replaying a display card has no session.
export type NativeSession = { agent: "codex" | "myflicker" | "workbuddy" | "orca"; threadId: string };
export type PageInvocation = { session?: NativeSession; assigned?: readonly string[] };
export type PageRequest = {
  invocation?: PageInvocation;
  editor?:string; asset_path: string; method: "apply_params" | "get_state"; params: Record<string, unknown>; view: string;
  target: { origin: string; route: string; handler: string; navigation?: Record<string, string> };
};
export type PageResult =
  | ({ ok:true;asset_path:string;view:string;action?:string;params:object } & (
      {state:object;feedback?:{busy:boolean;error:string};phase?:"observed";result?:never}
      | {phase:"executed";result:object;state?:never}
    ))
  | { ok: false; error: { code: string; message: string } };
// Local-only signal for work waiting on the mounted controller. It never
// enters a Page contract, native wire request, or an in-flight server write.
type Handler = (request: PageRequest, waiting?: AbortSignal) => Promise<PageResult> | PageResult;
export function describePage(pathname: string, search = "") {
  const matches = (pages as readonly PageSchema[]).flatMap(page => surfaceEntries(page).flatMap(([view, definition]) => {
    const params = matchView(page, view, pathname, search);
    return params ? [{ asset_path: page.asset_path, view:ownerView(page,view), editor:page.editors?.[view]?view:undefined, route: pathname, params,
      score: (page.editors?.[view]?20000:0) + (definition.navigation?.panel ? 10000 : 0) + Object.keys(definition.navigation ?? {}).length * 1000 + (definition.mode === "form" ? 100 : 0) + viewRoute(page, view).split("/").filter(s => s && !s.startsWith(":")).length }] : [];
  })).sort((a, b) => b.score - a.score);
  const found = matches[0];
  return { asset_path: found?.asset_path ?? null, view: found?.view ?? null, editor:found?.editor, route: pathname, params: found?.params ?? {} };
}
export const bindingKey = (asset: string, view: string, route: string) => asset + "#" + view + ":" + route;
export function pageError(code: string, message: string): PageResult { return { ok: false, error: { code, message } }; }
/** Dispatch within the originating tab. Asset, view, path identity and state are separate. */
export function createPageBridge(open: (url: string) => void) {
  const handlers = new Map<string, Handler>();
  let pending: { key: string; pathname: string; run: (handler: Handler) => void; cancel: () => void } | undefined;
  let busy = false;
  /** Observation uses only the active controller, never route filling or navigation. */
  function readCurrent(request: PageRequest): Promise<PageResult> {
    if (request.target?.origin !== window.location.origin) return Promise.resolve(pageError('INVALID_TARGET', 'The page belongs to a different application.'));
    const pathname = window.location.pathname;
    let key: string;
    let project = (result: PageResult): PageResult => result;
    if (request.target.handler === 'mf-page') {
      if (!request.asset_path.startsWith('users/') || request.target.route !== '/mf/' + request.asset_path || request.view !== 'main') return Promise.resolve(pageError('INVALID_TARGET', 'Invalid portable page target.'));
      if (pathname !== request.target.route) return Promise.resolve(pageError('PAGE_NOT_ACTIVE', 'Open this page before reading its current state.'));
      key = bindingKey(request.asset_path, 'main', pathname);
      request = { ...request, params: {} };
    } else {
      const mapped = publicPageTarget(request.asset_path);
      if (!mapped || mapped.page.browser_only || request.target.handler !== mapped.page.invocation.handler) return Promise.resolve(pageError('INVALID_TARGET', 'Unknown page target.'));
      const names = mapped.target.form ? [mapped.target.form] : mapped.target.sections;
      if (!names.some(name => viewRoute(mapped.page, name) === request.target.route)) return Promise.resolve(pageError('INVALID_TARGET', 'The page route is not registered.'));
      const active = describePage(pathname, window.location.search);
      if (describeAgentPage(pathname, window.location.search).asset_path !== request.asset_path || !active.view) return Promise.resolve(pageError('PAGE_NOT_ACTIVE', 'Open this page before reading its current state.'));
      const name = active.editor ?? active.view;
      const definition = surface(mapped.page, name);
      key = bindingKey(mapped.page.asset_path, name, bindingRoute(definition, pathname, window.location.search));
      const asset = request.asset_path;
      project = result => {
        if (!result.ok) return result;
        if (result.phase === 'executed') return pageError('INVALID_READ', 'The page did not return an observation.');
        return { ...result, asset_path: asset, phase: 'observed', params: publicParameters(mapped.page, mapped.target, name, result.params),
          state: provide({ ...definition, returns: publicObservationSchema(mapped.page, mapped.target, name) }, result.state) };
      };
      request = { ...request, asset_path: mapped.page.asset_path, view: active.view, editor: active.editor, params: {} };
    }
    if (busy) return Promise.resolve(pageError('PAGE_BUSY', 'This tab is already processing a page action.'));
    busy = true;
    return new Promise(resolve => {
      let settled = false;
      const finish = (result: PageResult) => { if (settled) return; settled = true; window.clearTimeout(timeout); pending = undefined; busy = false; try { resolve(project(result)); } catch (error) { resolve(pageError('INVALID_OUTPUT', String(error))); } };
      const waiting = new AbortController();
      const timeout = window.setTimeout(() => {
        waiting.abort();
        finish(pageError('PAGE_TIMEOUT', 'The current page did not finish loading.'));
      }, 11000);
      const run = (handler: Handler) => {
        Promise.resolve().then(() => handler(request, waiting.signal)).then(finish, error => finish(pageError('PAGE_ERROR', String(error))));
      };
      const handler = handlers.get(key);
      if (handler) run(handler);
      else pending = { key, pathname, run, cancel: () => finish(pageError('PAGE_CHANGED', 'The page changed during the read.')) };
    });
  }
  return {
    routeChanged(pathname: string) { if (pending && pending.pathname !== pathname) pending.cancel(); },
    register(key: string, handler: Handler) {
      handlers.set(key, handler);
      if (pending?.key === key) { const next = pending; pending = undefined; next.run(handler); }
      return () => { if (handlers.get(key) === handler) handlers.delete(key); };
    },
    invoke(request: PageRequest, session?: NativeSession, readingReferences = false) {
      request = { ...request, invocation: { session, assigned: Object.keys(request.params ?? {}) } };
      // Applying even just a range can navigate and replace the active editor's
      // selection. Enforce this before consulting any handler or opening a route.
      if (readingReferences && (request.method === "get_state"
        ? describeAgentPage(window.location.pathname, window.location.search).asset_path !== request.asset_path
        : !request.params?.action)) {
        return Promise.resolve(pageError("REFERENCE_READ_ONLY",
          "No page was opened. Read the supplied Enterprise AI references. For missing data use view with the exact sem:// path, revision and next cursor, or the supplied continuation command."));
      }
      if (request.method === 'get_state') return readCurrent(request);
      if(request.target?.handler==='mf-page'){
        const pathname='/mf/'+request.asset_path;
        if(!request.asset_path.startsWith('users/')||request.view!=='main'||request.target.origin!==window.location.origin||request.target.route!==pathname)return Promise.resolve(pageError('INVALID_TARGET','Invalid portable page target.'));
        if(busy)return Promise.resolve(pageError('PAGE_BUSY','This tab is already processing a page action.'));
        busy=true;
        return new Promise<PageResult>(resolve=>{
          const key=bindingKey(request.asset_path,'main',pathname);
          let settled=false;
          const finish=(result:PageResult)=>{if(settled)return;settled=true;window.clearTimeout(timeout);pending=undefined;busy=false;resolve(result)};
          const timeout=window.setTimeout(()=>finish(pageError('PAGE_TIMEOUT','The portable page did not finish loading.')),11000);
          const run=(handler:Handler)=>{Promise.resolve().then(()=>handler(request)).then(finish,error=>finish(pageError('PAGE_ERROR',String(error))))};
          const handler=handlers.get(key);
          if(handler)run(handler);else{pending={key,pathname,run,cancel:()=>finish(pageError('PAGE_CHANGED','Navigation interrupted the page action.'))};try{open(pathname)}catch(error){finish(pageError('PAGE_ERROR',String(error)))}}
        });
      }
      const mapped=publicPageTarget(request.asset_path);
      const page=mapped?.page;
      if(!mapped||!mapped.target.sections.includes(request.view))return Promise.resolve(pageError("INVALID_TARGET","Unknown page or section."));
      if(mapped.target.form&&request.params.action!==mapped.target.form)return Promise.resolve(pageError("INVALID_TARGET","The requested form does not match this page."));
      const editor=typeof request.params.action==="string"?page?.editors?.[request.params.action]:undefined;
      if(editor&&!mapped.target.form)return Promise.resolve(pageError("INVALID_TARGET","Open the declared form page for this operation."));
      const name=editor?String(request.params.action):request.view;
      const view=page&&(editor?editor.form:page.views[request.view]);
      if(editor&&editor.view!==request.view)return Promise.resolve(pageError("INVALID_TARGET","The action belongs to a different page view."));
      const requestedAsset=request.asset_path;
      request={...request,asset_path:page?.asset_path??request.asset_path,editor:editor?name:undefined};
      if (!page || page.browser_only || !view || request.target?.origin !== window.location.origin ||
          request.target.handler !== page.invocation.handler || request.target.route !== viewRoute(page, name))
        return Promise.resolve(pageError("INVALID_TARGET", "The asset, view or invocation target is not registered in this application."));
      let pathname: string;
      let navigation: URLSearchParams;
      try {
        const { action, submit, ...patch } = request.params;
        if(submit!==undefined&&(!editor||typeof submit!=="boolean"))throw new Error("submit is only valid for a page action editor.");
        if (action !== undefined && !editor && (!view.actions || typeof action !== "string" || !Object.hasOwn(view.actions, action)))
          throw new Error("Unknown page action.");
        const matched = matchView(page, name, window.location.pathname, window.location.search);
        const source = matched ?? {};
        const checked = accept(view, defaults(view), patch);
        const values = { ...defaults(view), ...(matched ? readParams(view,new URLSearchParams(window.location.search)) : {}), ...source,
          ...Object.fromEntries(Object.keys(patch).map(key => [key,checked[key]])) };
        for (const [name, value] of Object.entries(source)) if (view.params.properties[name] && !Object.hasOwn(patch, name) && value) assertValue(view.params.properties[name], value);
        for (const name of view.query ?? []) if (view.mode === "form" && view.params.required.includes(name) && view.params.properties[name].ui?.widget === "hidden" && !values[name])
          throw new Error("Missing page location parameter \"" + name + "\".");
        pathname = source && Object.keys(source).length && Object.entries(source).every(([key, value]) => !Object.hasOwn(patch,key) || patch[key] === value) ? window.location.pathname : fillRoute(viewRoute(page, name), values);
        navigation = queryFor(view, values);
        // A locator already bound by the current route must not also be added
        // as query state. A read would otherwise navigate and reset form drafts
        // (including the Application row currently being edited in its menu).
        if (pathname === window.location.pathname) for (const [key,value] of Object.entries(source)) {
          if (values[key] === value) navigation.delete(key);
        }
        for (const [key, value] of Object.entries(view.navigation ?? {})) navigation.set(key, value);
      } catch (error) { return Promise.resolve(pageError("INVALID_PARAMS", (error as Error).message)); }
      if (busy) return Promise.resolve(pageError("PAGE_BUSY", "This tab is already processing a page action."));
      busy = true;
      return new Promise<PageResult>(resolve => {
        let settled = false;
        const finish = (result: PageResult) => {
          if (settled) return; settled = true; window.clearTimeout(timeout); pending = undefined; busy = false;
          if(!result.ok){resolve(result);return;}
          try {
            const params = publicParameters(page, mapped.target, name, result.params);
            if (result.phase === "executed") resolve({ ...result, asset_path: requestedAsset, params });
            else resolve({
              ...result, asset_path: requestedAsset, params,
              state: provide({ ...view, returns: publicObservationSchema(page, mapped.target, name) }, result.state),
            });
          } catch (error) {
            resolve(pageError("INVALID_OUTPUT", String(error)));
          }
        };
        const waiting = new AbortController();
        const timeout = window.setTimeout(() => {
          waiting.abort();
          finish(pageError("PAGE_TIMEOUT", "The page did not finish the operation in time. Read its state before retrying a write."));
        }, 11000);
        const run = (handler: Handler) => {
          Promise.resolve().then(() => handler(request, waiting.signal)).then(finish, error =>
            finish(pageError("PAGE_ERROR", error instanceof Error ? error.message : "The page operation failed.")));
        };
        const key = bindingKey(page.asset_path, name, bindingRoute(view,pathname,navigation.toString()));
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

/** Public page identity from the same visible route; no second page state is created. */
export function describeAgentPage(pathname:string,search=""){
 if(pathname.startsWith('/mf/users/'))return {asset_path:decodeURIComponent(pathname.slice(4)),section:'main',route:pathname,params:Object.fromEntries(new URLSearchParams(search))};
 const current=describePage(pathname,search),page=pages.find(page=>page.asset_path===current.asset_path);
 if(!page)return {...current,section:current.view,view:undefined};
 const selected=Boolean(current.params.applicationId||new URLSearchParams(search).get("applicationId"));
 const candidates=publicTargets(page).filter(target=>current.editor?target.form===current.editor:!target.form&&target.sections.includes(current.view??""));
 const target=candidates.find(target=>selected?!target.excludeParams?.includes("applicationId"):target.excludeParams?.includes("applicationId"))??candidates[0];
 return {asset_path:target?.asset??null,section:target?.form?undefined:current.view,route:current.route,params:target?publicParameters(page,target,current.editor??current.view!,current.params):current.params};
}
