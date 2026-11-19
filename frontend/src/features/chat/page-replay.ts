import { publicPageTarget } from '@/lib/pages/catalog';
import { defaults } from '@/lib/pages/contract';
import { surface } from '@/lib/pages/schema';
import { viewRoute } from '@/lib/pages/routes';
import type { PageRequest } from './page-bridge';
import type { PageSnapshot } from './display-to-user';

/** Resolve public identity against current declarations; never trust a recorded URL. */
export function pageReplayRequest(snapshot: PageSnapshot, origin: string): PageRequest {
  const params = { ...snapshot.params };
  delete params.action;
  delete params.submit;
  if (/^users\/[a-z0-9][a-z0-9_-]*\/pages\/[a-zA-Z0-9_/-]+$/.test(snapshot.asset_path) && !snapshot.asset_path.split('/').includes('..')) {
    return { asset_path: snapshot.asset_path, view: 'main', method: 'apply_params', params,
      target: { origin, route: '/mf/' + snapshot.asset_path, handler: 'mf-page' } };
  }
  const mapped = publicPageTarget(snapshot.asset_path);
  if (!mapped) throw new Error('This page is no longer available.');
  const { page, target } = mapped;
  const view = snapshot.section || target.defaultSection;
  if (!target.sections.includes(view)) throw new Error('This page section is no longer available.');
  const name = target.form || view;
  const definition = surface(page, name);
  const values = { ...defaults(definition), ...params };
  for (const key of target.excludeParams || []) values[key] = definition.params.properties[key]?.default;
  if (target.form) { values.action = target.form; values.submit = false; }
  return { asset_path: snapshot.asset_path, view, method: 'apply_params', params: values,
    target: { origin, route: viewRoute(page, name), handler: page.invocation.handler } };
}
