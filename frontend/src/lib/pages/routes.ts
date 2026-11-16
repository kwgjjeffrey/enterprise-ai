import { matchPath } from "react-router-dom";
import type { PageSchema, PageView } from "./schema";
import {surface} from "./schema";
export const viewRoute = (page: PageSchema, view: string) => surface(page,view).route ?? page.invocation.route;
export const routeKeys = (route: string) => [...route.matchAll(/:([A-Za-z][A-Za-z0-9_]*)/g)].map((match) => match[1]);
export function fillRoute(route: string, params: Record<string, unknown>) {
  return route.replace(/:([A-Za-z][A-Za-z0-9_]*)/g, (_, name: string) => {
    if (typeof params[name] !== "string" || !params[name]) throw new Error(`Missing page location parameter "${name}".`);
    return encodeURIComponent(params[name]);
  });
}
export function matchView(page: PageSchema, name: string, pathname: string, search: string) {
  const view = surface(page,name);
  const route = [viewRoute(page, name), ...(view.aliases ?? [])].map((path) => matchPath({ path, end: true }, pathname)).find(Boolean);
  const query = new URLSearchParams(search);
  return route && Object.entries(view.navigation ?? {}).every(([key, value]) => query.get(key) === value) ? route.params : null;
}
export function queryFields(view: PageView, route: string) {
  return view.query ?? (view.mode === "form" ? [] : Object.keys(view.params.properties).filter((name) => !routeKeys(route).includes(name)));
}
export function bindingRoute(view: PageView, pathname: string, search: string) {
  const source = new URLSearchParams(search), query = new URLSearchParams();
  if (view.mode === "form") for (const name of view.query ?? []) {
    const value = source.get(name);
    if (value && value !== String(view.params.properties[name].default ?? "")) query.set(name, value);
  }
  return pathname + (query.size ? "?" + query : "");
}
