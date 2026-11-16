/**
 * 附件帮手(模板自带)。附件有两条来源,渲染统一走 attHref(a):
 *
 *  A) 手动上传(用户点「上传」选文件)——走【上传中转函数】(如 <app>-upload):POST 收 multipart 的 file、
 *     转存 Managed Files,返回不透明的 fileId。Edge Function 复用平台 app-bundle-cicd 地址与
 *     Kconf 注入的读取委托密钥；页面按当前同源 edge-function 路由派生查看地址，
 *     因此业务数据绝不固化某个环境的域名。
 *
 *  B) agent 帮填(本机 Claude Code)——agent 碰不了浏览器文件框、也【绝不能】把字节塞进上下文(会撑爆),
 *     所以它只吐一个【本机绝对路径】。页面把它当 href 走平台端点 /api/runner/files/content?path=…:
 *     后端经 WS 隧道找你在线的 runner、在你机器上读盘回流。**这是平台通用原语,任何 app 免费用,
 *     不需 per-page 上传函数。** 代价:活取——你的 runner 离线时看不了(要耐久就走 A 或提交时固化)。
 *
 * 一个附件的新持久形态 = { name, fileId, contentType?, sizeBytes? }。url/key/path 只为历史值或
 * agent 本机文件兼容；渲染一律用 attHref(a, uploadFn) 取 href,别自己拼。
 */
const FN_BASE = '/api/edge-fn';

export type Attachment = {
  name: string
  fileId?: string
  contentType?: string
  sizeBytes?: number
  url?: string
  path?: string
  key?: string
  error?: string
}

/** 手动上传：仅保存 Managed Files 的逻辑 fileId。multipart 不设 Content-Type，让浏览器带 boundary。 */
export async function uploadFile(slug: string, file: File): Promise<Attachment> {
  const fd = new FormData();
  fd.append('file', file, file.name);
  const res = await fetch(`${FN_BASE}/${slug}`, { method: 'POST', body: fd });
  const d = await res.json();
  if (!d.ok) throw new Error(d.error ?? '上传失败');
  return {
    name: d.name || file.name,
    fileId: d.fileId || d.key,
    contentType: d.contentType || file.type || undefined,
    sizeBytes: Number.isFinite(d.sizeBytes) ? d.sizeBytes : file.size,
  }
}

/** 删除只由上传者的 edge-function 调用；组件不能把删除授权当作 UI 状态。 */
export async function deleteFile(slug: string, fileId: string): Promise<void> {
  const res = await fetch(`${FN_BASE}/${slug}?fileId=${encodeURIComponent(fileId)}`, { method: 'DELETE' })
  if (res.status === 204) return
  const d = await res.json().catch(() => ({}))
  throw new Error(d.error ?? '删除附件失败')
}

/** 本机 runner 文件隧道:把一个【本机绝对路径】变成可当 href 的平台端点。后端→WS 隧道→runner 读盘回流。
 *  通用——所有 app 共用,不需 per-page 上传函数。runner 省略时后端取用户当前唯一在线的 runner。 */
export function runnerFileHref(path: string, runner?: string): string {
  const r = runner ? `runner=${encodeURIComponent(runner)}&` : '';
  return `/api/runner/files/content?${r}path=${encodeURIComponent(path)}`;
}

/** 这个附件若还是【本机文件】(agent 帮填给的 path,或误吐的 file:// url),返回它的本机绝对路径;
 *  已固化成耐久桶链接(或空)则返回 null。UploadCell 据此判断哪些要"取字节→传桶"固化。 */
export function localPathOf(a: Attachment): string | null {
  if (a.path) return a.path;
  const u = a.url ?? '';
  if (u.startsWith('file://')) return decodeURIComponent(u.replace(/^file:\/\/+/, '/'));
  return null;
}

/** 取可点 href:本机文件走 runner 隧道活取(固化前的即时预览);已固化的耐久链接原样用。 */
export function attHref(a: Attachment, uploadFn?: string): string {
  const p = localPathOf(a);
  if (p) return runnerFileHref(p)
  const fileId = a.fileId || a.key
  if (fileId && uploadFn) return `${FN_BASE}/${uploadFn}?fileId=${encodeURIComponent(fileId)}`
  return a.url || '#'
}
