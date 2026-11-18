/**
 * 取数帮手（模板自带）。两条读通道：
 *   query(sql)        — 通用 SELECT 网关（edge function execute-query）
 *   callFn(slug, q)   — 调专用 edge function（GET + query 参数）
 * 已内置：ok 判断抛错、amount 之类 numeric 字段返回字符串的坑由 num() 处理。
 *
 * 身份（标准协议）：默认 FN_BASE 为同源 /api/edge-fn——应用经 module federation
 * 注入宿主（star_trek 壳子）页面运行，相对路径打到壳子的 BFF，由它在服务端贴上
 * 当前 SSO 登录用户的 InsForge JWT。浏览器不读取 endpoint 或 credential 环境变量；
 * 本地调试也应经本机 BFF/网关的同源路径。
 */
import { PEOPLE_SOURCE, registeredPeople } from './people-source'
import {CHANNEL_SOURCE,channelSources} from './channel-source'
import { DEPARTMENT_SOURCE, departments } from './department-source'
const FN_BASE = '/api/edge-fn'

function headers(json = false): HeadersInit {
  const h: Record<string, string> = {}
  if (json) h['Content-Type'] = 'application/json'
  return h
}

/** numeric 字段 API 返回字符串（如 "200.00"），求和/比较前必须过 num() */
export const num = (v: unknown): number => Number(v ?? 0)

const errorMessage = (error: unknown, fallback: string): string => {
  if (typeof error === 'string') return error
  if (error && typeof error === 'object' && typeof (error as { message?: unknown }).message === 'string')
    return (error as { message: string }).message
  return fallback
}

export async function query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  const res = await fetch(`${FN_BASE}/execute-query`, {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify({ sql }),
  })
  const d = await res.json()
  if (!d.ok) throw new Error(d.error ?? '查询失败')
  return d.rows as T[]
}

export async function callFn<T = Record<string, unknown>>(
  slug: string,
  params: Record<string, string> = {},
): Promise<T> {
  if (slug === PEOPLE_SOURCE) return await registeredPeople(params) as T
  if (slug === CHANNEL_SOURCE) return await channelSources(params) as T
  if (slug === DEPARTMENT_SOURCE) return await departments(params) as T
  const q = new URLSearchParams(params).toString()
  const res = await fetch(`${FN_BASE}/${slug}${q ? `?${q}` : ''}`, {
    headers: headers(),
  })
  const d = await res.json()
  if (!d.ok) throw new Error(errorMessage(d.error, `调用 ${slug} 失败`))
  return d as T
}

/** 写操作：POST JSON 到 edge function。调用前必须经过用户在 GUI 里的确认步骤
 *（确认面板/卡片）。经用户授权的隔离验收必须测试真实提交、持久化和失败路径，
 * 使用独立测试记录并清理；不得修改真实业务记录或把未执行写链路报告为通过。 */
export async function postFn<T = Record<string, unknown>>(
  slug: string,
  body: Record<string, unknown>,
): Promise<T> {
  const res = await fetch(`${FN_BASE}/${slug}`, {
    method: 'POST',
    headers: headers(true),
    body: JSON.stringify(body),
  })
  const d = await res.json()
  if (!d.ok) throw new Error(errorMessage(d.error, `提交 ${slug} 失败`))
  return d as T
}

/** Call a registered external function using the browser's existing business session. */
export async function callAsset<T = Record<string, unknown>>(
  asset: string,
  payload: { query?: Record<string, unknown>; path?: Record<string, string | number>; body?: unknown } = {},
): Promise<T> {
  const bridge = (window as Window & { omniInvocation?: {
    version: number;
    callAsset: (asset: string, payload: unknown) => Promise<{ status: number; result: T }>;
  } }).omniInvocation;
  if (bridge?.version === 1) {
    const response = await bridge.callAsset(asset, payload);
    return response.result;
  }
  const response = await fetch(`/api/invocations/resolve?kind=function&asset_path=${encodeURIComponent(asset)}`);
  if (!response.ok) throw new Error(`读取接口映射失败 (${response.status})`);
  const metadata = await response.json();
  const binding = metadata.bindings?.find((item: { assetPath: string }) => item.assetPath === asset);
  if (!binding || binding.kind !== 'function' || binding.type !== 'http' || binding.auth !== 'session')
    throw new Error('该接口没有可供页面使用的 session HTTP 绑定');
  const path = String(binding.path).replace(/\{([^}]+)\}/g, (_: string, key: string) => {
    if (payload.path?.[key] === undefined) throw new Error(`缺少路径参数 ${key}`);
    return encodeURIComponent(String(payload.path[key]));
  });
  const target = new URL(path, binding.origin);
  if (target.origin !== new URL(binding.origin).origin || target.protocol !== 'https:')
    throw new Error('接口映射必须指向已登记的 HTTPS 来源');
  for (const [key, value] of Object.entries(payload.query || {}))
    if (value !== undefined && value !== null && value !== '') target.searchParams.set(key, String(value));
  const relay = await fetch('/api/berg/relay', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ request: {
      method: binding.method, url: target.toString(),
      headers: payload.body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: payload.body === undefined ? '' : JSON.stringify(payload.body),
    } }),
  });
  if (!relay.ok) {
    const failure = await relay.json().catch(() => ({}));
    throw new Error(`业务请求中继失败 (${relay.status})：${failure.error || '请检查 BERG 扩展、连接及业务登录状态'}`);
  }
  const result = await relay.json();
  if (!Number.isInteger(result.status) || !result.body || typeof result.body.value !== 'string')
    throw new Error('BERG 返回了无效的业务响应');
  if (result.status < 200 || result.status >= 300)
    throw new Error(`业务接口返回 HTTP ${result.status}`);
  let raw: string;
  if (result.body.encoding === 'utf8') raw = result.body.value;
  else if (result.body.encoding === 'base64url') {
    const value = result.body.value.replace(/-/g, '+').replace(/_/g, '/');
    raw = new TextDecoder().decode(Uint8Array.from(atob(value), c => c.charCodeAt(0)));
  } else throw new Error('BERG 返回了不支持的响应编码');
  try { return JSON.parse(raw) as T; }
  catch { throw new Error('业务接口返回了非 JSON 内容，请检查业务登录状态'); }
}
