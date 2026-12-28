import {createInstance} from '@module-federation/enhanced/runtime';
import {accept, provide, readParams, queryFor} from '../contracts/contract';
import {PAGE_PROTOCOL, type HttpInvocationRef, type PageContext, type PageModule} from '../contracts/runtime';
import type {PageSchema} from '../contracts/schema';
import {localChannel} from './local';

type PageRequest = {
  asset_path: string; view: string; method: string; params: Record<string, unknown>;
  target: {handler: string; route: string; origin: string};
};
type PageResult = Record<string, unknown>;
const status = document.getElementById('runner-status')!;
const skeleton = document.getElementById('runner-skeleton')!;
const asset = decodeURIComponent(location.pathname.replace(/^\/pages\//, ''));
const instance = crypto.randomUUID();

async function json(path: string, init?: RequestInit) {
  const response = await fetch(path, {credentials: 'same-origin', ...init});
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? `HTTP ${response.status}`);
  return data;
}

async function start() {
  const config = await json('/api/pages/open?asset_path=' + encodeURIComponent(asset));
  if (config.assetPath !== asset) {
    if (window.parent === window) location.replace('/pages/' + config.assetPath + location.search + location.hash);
    else window.parent.postMessage({type:'page.canonical',asset_path:asset,canonical:config.assetPath},location.origin);
    return;
  }
  const page = config.page as PageSchema & {runtime?: {protocol: string; version: number; remote: string}};
  if (page.runtime && (page.runtime.protocol !== PAGE_PROTOCOL.name || page.runtime.version !== PAGE_PROTOCOL.version))
    throw new Error('This page requires an unsupported runner protocol.');
  const view = page.views.main;
  document.title = page.display_name ?? 'User page';
  let params = readParams(view, new URLSearchParams(location.search));
  let state: object | undefined, failure = '', pending = true, revision = 0, busy = false;
  const subscribers = new Set<(params: Record<string, unknown>) => void>();
  const local = localChannel(config.daemonUrl, () => json('/api/agent-apps/local-ticket', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({assetPath: asset, buildId: config.buildId}),
  }), () => subscribers.forEach(listener => listener(params)));
  window.addEventListener('pagehide', local.dispose, {once: true});

  function update(patch: Record<string, unknown>) {
    params = accept(view, params, patch);
    state = undefined; failure = ''; pending = true; revision++;
    const query = queryFor(view, params).toString();
    history.replaceState(null, '', location.pathname + (query ? '?' + query : '') + location.hash);
    subscribers.forEach(listener => listener(params));
    if (window.parent !== window)
      window.parent.postMessage({type: 'page.params', asset_path: asset, query}, location.origin);
    return params;
  }

  async function invoke(request: PageRequest): Promise<PageResult> {
    if (request.asset_path !== asset || request.target.handler !== 'mf-page' || request.view !== 'main' ||
        request.target.route !== page.invocation.route || request.target.origin !== location.origin)
      return {ok: false, error: {code: 'INVALID_TARGET', message: 'This runner does not own the requested page.'}};
    if (busy) return {ok: false, error: {code: 'PAGE_BUSY', message: 'This page is processing another request.'}};
    busy = true;
    try {
      if (request.params.section !== undefined && request.params.section !== 'main') throw new Error('Unknown page section.');
      const {section, ...patch} = request.params;
      if (request.method !== 'get_state') update(patch);
      const expected = revision, end = Date.now() + 10000;
      while (pending && Date.now() < end) await new Promise(resolve => setTimeout(resolve, 25));
      if (expected !== revision) throw new Error('The page changed during this request.');
      if (pending) throw new Error('The API result did not finish loading.');
      if (failure) throw new Error(failure);
      if (!state) throw new Error('The page has no observed state.');
      return {ok: true, asset_path: asset, buildId: config.buildId, view: 'main', phase: 'observed', params, state: provide(view, state)};
    } catch (error) {
      return {ok: false, error: {code: 'PAGE_ERROR', message: (error as Error).message}};
    } finally { busy = false; }
  }

  const context: PageContext = {
    protocolVersion: PAGE_PROTOCOL.version,
    page: {assetPath: asset, buildId: config.buildId, version: config.version, title: page.display_name ?? 'User page'},
    get params() {return params;}, schema: view, accept: update,
    subscribe(listener) {subscribers.add(listener); return () => {subscribers.delete(listener);};},
    pending() {pending = true; state = undefined; failure = '';},
    provide(value) {state = provide(view, value); pending = false; failure = '';},
    fail(message) {failure = message; pending = false;},
    async api<T>(reference: string | HttpInvocationRef, values?: object): Promise<T> {
      if (typeof reference === 'string' && reference.startsWith('local/'))
        return local.call<T>(reference.slice(6), values);
      if (typeof reference !== 'string') {
        const target = new URL(reference.path, location.origin);
        if (target.origin !== location.origin || !target.pathname.startsWith('/api/') || target.hash) {
          throw new Error('Invalid ATS invocation reference.');
        }
        return json(target.pathname + target.search, {
          method: reference.method,
          ...(reference.body === undefined ? {} : {
            headers: {'Content-Type': 'application/json'}, body: JSON.stringify(reference.body),
          }),
        });
      }
      return (await json('/api/pages/invoke', {
        method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({operation: 'action.function', asset_path: reference, params: values}),
      })).data;
    },
  };
  // Runtime loads compiled ES modules. No source transpiler, dev server or build tool is used here.
  const manifestUrl = new URL(config.manifest, location.origin).href;
  const manifest = await json(manifestUrl), remoteName = manifest.name;
  if (page.runtime && page.runtime.remote !== remoteName) throw new Error('The page contract and MF manifest identities differ.');
  const mf = createInstance({
    name: 'page_runner_' + instance.replaceAll('-', ''),
    remotes: [{name: remoteName, entry: manifestUrl, type: 'module'}],
    plugins: [{
      name: 'ats-page-manifest',
      fetch(url) {
        if (url === manifestUrl) return Promise.resolve(Response.json(manifest));
      },
    }],
  });
  const remote = await mf.loadRemote<PageModule>(remoteName + '/Page');
  if (typeof remote?.mount !== 'function') throw new Error('This MF module does not export mount().');
  const unmount = remote.mount(document.getElementById('page')!, context);
  if (typeof unmount !== 'function') throw new Error('Page mount() must return its cleanup function.');
  (window as any).__pageRunner = {instance, asset, buildId: config.buildId, invoke};

  skeleton.hidden = true;
  if (window.parent !== window) {
    const receive = async (event: MessageEvent) => {
      if (event.origin !== location.origin || event.source !== window.parent || event.data?.type !== 'page.invoke') return;
      const result = await invoke(event.data.request);
      window.parent.postMessage({type: 'page.result', requestId: event.data.requestId, result}, location.origin);
    };
    window.addEventListener('message', receive);
    window.parent.postMessage({type: 'page.ready', asset_path: asset, buildId: config.buildId, protocolVersion: PAGE_PROTOCOL.version}, location.origin);
    status.hidden = true;
    window.addEventListener('pagehide', () => {window.removeEventListener('message', receive); unmount();}, {once: true});
    return;
  }

  status.hidden = false;
  const session = await json('/api/auth/session');
  let socket: WebSocket | undefined, disposed = false, retry: ReturnType<typeof setTimeout>;
  function connect() {
    if (disposed) return;
    const url = new URL(config.daemonUrl ?? 'ws://127.0.0.1:4184/api/pages');
    url.searchParams.set('asset_path', asset); url.searchParams.set('tabId', instance);
    if (session.user?.id) url.searchParams.set('userId', session.user.id);
    socket = new WebSocket(url);
    socket.onopen = () => {status.textContent = 'Connecting agent…';};
    socket.onmessage = async ({data}) => {
      const event = JSON.parse(data);
      if (event.type === 'page.ready') status.textContent = 'Agent connected · Instance ' + instance;
      if (event.type === 'page.invoke') socket?.send(JSON.stringify({type: 'page.result', requestId: event.requestId, result: await invoke(event.request)}));
    };
    socket.onclose = () => {status.textContent = 'Page ready · Start Recruitment Superpower to connect your agent'; retry = setTimeout(connect, 2000);};
    socket.onerror = () => {status.textContent = 'Page ready · Agent connection unavailable';};
  }
  connect();
  window.addEventListener('pagehide', () => {disposed = true; clearTimeout(retry); socket?.close(); unmount();}, {once: true});
}

start().catch(error => {
  skeleton.hidden = true;
  status.hidden = false;
  status.textContent = error.message;
  if (error.message.includes('Sign in')) {
    const link = document.createElement('a');
    link.href = '/api/auth/google/login?returnTo=' + encodeURIComponent(location.pathname + location.search);
    link.textContent = ' Sign in'; status.append(link);
  }
});
