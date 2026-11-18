/**
 * auto.tsx —— schema 驱动的渲染件。把一份字段元数据(schema 节点)实例化成具体 UI，不手写字段。
 *
 * 颗粒度/组合：三个件互相递归，自然支持嵌套——
 *  · AutoObject(props)  ：字段表 → 表单/详情。scalar→字段，object→分组(recurse)，array→AutoTable。
 *  · AutoTable(node)    ：array(items=object) → 表。editable 时单元格用 AutoInput 可改。
 *  · AutoInput(node)    ：一个标量 → 控件（enum→下拉、数字→number、其它→text）。
 *
 * 模式：editable=true 出可编辑控件（对应 params/modify）；false 出只读展示（对应 returns/display）。
 * widget 提示展示样式（currency/date/datetime/badge…）。组件「被引入」= 由节点的 type/widget 自动分派，无需手挑。
 * 样式：Tailwind 类名 + theme.css token（皮肤契约见 ui.tsx 头注），不写行内观感样式。
 *
 * 变更记录：
 *  v1.2  2026-07  combobox 重构：搜索型 enumSource 由 "Input+Select 并排" 改为单框浮动下拉，
 *                 避免视觉上出现两个独立控件。
 *        2026-07  widget:'datetime' 补 AutoInput 的编辑态处理（之前只有 readDisplay 支持，
 *                 编辑时会 fall-through 成普通文本框）。
 *  v1.3  2026-07  组件词汇表扩容(协议 docs/app-schema-vocabulary-design/design.md)：
 *                 固定枚举→shadcn Select(原:原生 select)；boolean→Switch(原:掉进文本框)；
 *                 新增 multiselect(多选 chips)/cascade(级联下钻)/tree(树选择/只读树)；
 *                 readonly 字段编辑态改走 readDisplay 文本(原:disabled input)；
 *                 AutoTable 支持混合可编辑(readonly 列出文本)与 rowActions 行操作列。
 */
import { useEffect, useId, useRef, useState, Fragment, type KeyboardEvent, type ReactNode, type JSX } from 'react'
import { RiAddLine, RiArrowDownSLine, RiAttachment2Line, RiCheckLine, RiCloseLine, RiErrorWarningLine } from './remix-icons'
import { Field, Input, Textarea, Badge, Switch, fmt, cn, controlCls } from './ui'
import { Checkbox, RadioGroup, CheckboxGroup, TagsInput, PercentInput, percentText } from './field-controls'
import { Select as ShSelect, SelectTrigger, SelectValue, SelectContent, SelectItem } from './ui/select'
import { FloatingLayer } from './portal'
import type { Node } from './schema'
import { DatePicker, TimePicker, MonthPicker, DateTimePicker } from './ui/temporal'
import { DateRangePicker } from './ui/daterange'
import { callFn } from './api'
import { uploadFile, attHref, runnerFileHref, localPathOf, type Attachment } from './upload'
import { FileField } from './file_field'

// 宽进:除数组外也认【JSON 字符串】——schema 类型声明错(string)时 agent 会把数组 stringify 传进来,
// 历史消息/别家模型也会犯。这里 parse 兜住,别让附件静默消失(2026-07-02 报销实测事故;
// 另一半教训:附件字段在 <page>.schema.ts 里必须 f.array 声明,别用 f.string——schema 是 agent 的类型真源)。
const asAtts = (v: unknown): Attachment[] => {
  if (Array.isArray(v)) return v as Attachment[]
  if (typeof v === 'string' && v.trim().startsWith('[')) {
    try { const p = JSON.parse(v); if (Array.isArray(p)) return p as Attachment[] } catch { /* 不是 JSON,当空 */ }
  }
  return []
}

// 附件展示名:name 缺省取路径末段(agent 帮填只给 {path} 是常态)。tooltip 也用它,别打出 "undefined"。
const attName = (a: Attachment) => a.name || (a.path || '').split('/').pop() || '附件'

// 字段标签:短 title 优先(表头/字段名),缺省 description(可以长,是写给 agent 的)。
const label = (n: Node) => n.title || n.description
// 解释只在给了 title 时才单独显示:没给 title 的话 label 本身就是 description,再显示一遍就是重影。
const hint = (n: Node) => (n.title && n.description !== n.title ? n.description : undefined)

// widget:'hidden' 的字段不渲染(accept 仍管理、代填仍可达)——定位参(如"编辑哪张草稿"的 id)专用。
const visible = (names: string[], cols: Record<string, Node>) => names.filter((n) => cols[n]?.widget !== 'hidden')

function readDisplay(node: Node, v: unknown) {
  // 布尔:是/否徽章(labels 可覆盖显示文本;true/false 键)。widget 显式指定时让 widget 赢。
  if (node.type === 'boolean' && (!node.widget || node.widget === 'checkbox')) {
    const b = v === true || v === 'true'
    return <Badge tone={b ? 'true' : 'false'}>{node.labels?.[String(b)] ?? (b ? '是' : '否')}</Badge>
  }
  switch (node.widget) {
    case 'currency': return fmt.money(v, 2)
    case 'date': return /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? '')) ? String(v) : fmt.date(v)
    case 'datetime': return fmt.datetime(v)
    case 'percent': return percentText(v) === '' ? '—' : `${percentText(v)}%`
    case 'textarea': return <span className="whitespace-pre-wrap break-words">{String(v ?? '')}</span>
    case 'upload': return <FileField slug={node.uploadFn || ''} value={asAtts(v)} mode="view" />
    // 多选:标签串(labels 映射中文;值本身不变)。
    case 'tags':
    case 'checkbox-group':
    case 'multiselect': {
      const arr = Array.isArray(v) ? v : []
      if (!arr.length) return '—'
      return (
        <span className="flex flex-wrap gap-1">
          {arr.map((x, i) => <Badge key={i} tone={String(x)}>{node.labels?.[String(x)] ?? String(x)}</Badge>)}
        </span>
      )
    }
    // 级联:emit:'path' 存数组 → 斜杠串;emit:'leaf' 存标量 → 原样。
    case 'cascade': return Array.isArray(v) ? v.map(String).join(' / ') : String(v ?? '')
    // 人员/部门(业务组件):值 = 选项引用对象 {value,label,...}(存储组件化,展示数据随值落库)——
    // 只读态直接显 label,零接口;兼容裸 username/code(存量/agent 代填)退回显示 value。
    case 'person': {
      const refs = asRefs(v, node.type === 'array')
      if (!refs.length) return '—'
      return (
        <span className="flex flex-wrap items-center gap-1">
          {refs.map((r, i) => (
            <span key={i} className="inline-flex items-center gap-1 rounded-full bg-secondary py-0.5 pl-0.5 pr-1.5 text-xs">
              <AvatarDot src={r.avatar as string} name={(r.label as string) || r.value} size={4} />
              {(r.label as string) || r.value}
            </span>
          ))}
        </span>
      )
    }
    case 'dept': {
      const refs = asRefs(v, node.type === 'array')
      if (!refs.length) return '—'
      return refs.map((r) => (r.label as string) || r.value).join('、')
    }
    // 树:readonly 展示 = 只读缩进树(值为嵌套 {label,children});选择型的只读态 = 值/标签串。
    case 'tree': {
      if (node.readonly) return <TreeReadonly v={v} />
      return Array.isArray(v) ? v.map(String).join('、') : String(v ?? '')
    }
    // tone 用原始值(颜色按值映射);显示文本优先取 labels 里的中文标签,没有才回落原始值。
    case 'badge': { const raw = String(v ?? ''); return <Badge tone={raw}>{node.labels?.[raw] ?? raw}</Badge> }
    case 'attachments': {
      const atts = asAtts(v)
      if (!atts.length) return '—'
      return (
        <div className="flex flex-col gap-0.5">
          {atts.map((a, i) => (
            <a key={i} href={attHref(a)} target="_blank" rel="noreferrer" title={attName(a)}
              className="max-w-40 truncate text-xs text-primary no-underline">
              <RiAttachment2Line className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
              {attName(a)}
            </a>
          ))}
        </div>
      )
    }
    // labels is a field contract, not a badge-only feature; readonly select must
    // show the same label as its editor while provide retains the original value.
    default: { const raw = String(v ?? ''); return node.labels?.[raw] ?? raw }
  }
}

// ── enumSource fn 形态:传统元数据驱动 select(对齐 amis 惯例)────────────────────
const digPath = (o: unknown, p: string) =>
  p.split('.').reduce<unknown>((c, k) => (c as Record<string, unknown> | null)?.[k], o)

/** 参数模板代入:'${term}'=检索词、'${字段}'=本视图兄弟字段当前值(级联)。空值参数不传,让函数自己决定缺省行为。 */
function resolveParams(tpl: Record<string, unknown> | undefined, term: string, ctx: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(tpl || {})) {
    if (v === '${term}') { if (term) out[k] = term; continue }
    const m = typeof v === 'string' ? v.match(/^\$\{(\w+)\}$/) : null
    if (m) { const dep = ctx?.[m[1]]; if (dep !== undefined && dep !== null && dep !== '') out[k] = dep; continue }
    out[k] = v
  }
  return out
}

type FnSrc = { fn: string; params?: Record<string, unknown>; dataPath?: string; valueField?: string; labelField?: string }
type Option = { value: string; label: string; [k: string]: unknown }

/** 响应 → {value,label}[]:定位一次(dataPath,缺省惯例探 options→rows→items),映射平取(平字段名,缺省 value/label)。
 *  保留原始 row 的全部字段(包括 meta)，让 onSelectFill 能从 meta 里回填。
 *  后向兼容:旧调用方仅读 {value,label} 字段，meta 只对声明了 onSelectFill 的字段生效。 */
function extractOptions(res: unknown, src: FnSrc): Option[] | null {
  const r = res as Record<string, unknown> | null
  const list = src.dataPath ? digPath(res, src.dataPath) : r?.options ?? r?.rows ?? r?.items
  if (!Array.isArray(list)) return null
  const vf = src.valueField ?? 'value', lf = src.labelField ?? 'label'
  return list
    .filter((it) => it && typeof it === 'object')
    .map((it) => {
      const row = it as Record<string, unknown>
      const value = String(row[vf] ?? '')
      const label = String(row[lf] ?? row[vf] ?? '') || value
      return { value, label, meta: (row.meta as Record<string, unknown>) || undefined, ...row } as Option
    })
    .filter((o) => o.value !== '')
}

/* ── 选择族(fn 源单选/固定枚举/多选/级联/树)——外观契约【只此一种】(用户实测点名统一)────────
 *  · 触发器 = select 式整框:Remix SVG 下箭头(与 Radix Select 同款;别用 "▾" 字符,小且不统一);
 *    有值且非必填时 hover 箭头切换为清空图标(同一位置切换,不并排——行业惯例);
 *  · 面板 = 触发器正下浮层,可检索的带面板内搜索框(不再有"输入框本体"式 combobox——族内只此一种交互);
 *  · 外点关闭监听 pointerdown(Radix 触发器在 pointerdown 里 preventDefault 会抑制派生 mouse 事件,
 *    监听 mousedown 永不触发 → 两个下拉同开,实栽);
 *  · 选中缓存 label(labelCache)——选项列表随检索/翻层变化,别从当前列表反查显示文本
 *    (否则选中后触发器显示 code 而不是名字,实栽)。
 *  失败纪律不变:数据源坏了 = 红字 + 重试,绝不降级成文本框。 */

/** 预置 label 池：程序化填值（quickFill/代填）时，值对应的显示名由数据源一并给出（如
 *  return-user-holding 的 labels 映射）。组件自身的 labelCache 只记「用户亲手选过」的选项，
 *  预填不经过选择动作；且初值反查依赖 options 空词返回（options-label 空词=空列表，查不到）——
 *  没有这个池，预填的型号/人员就退回显示 code（2026-07-17 实栽，用户截图点名）。
 *  模块级单例、只增不清：value→label 映射是稳定事实，跨视图共享无害。 */
const seededLabels: Record<string, string> = {}
export function seedLabels(map?: Record<string, unknown> | null) {
  if (!map || typeof map !== 'object') return
  for (const [k, v] of Object.entries(map)) if (typeof v === 'string' && v) seededLabels[k] = v
}

const failCls = 'text-[11px] text-destructive'
const retryCls = 'cursor-pointer whitespace-nowrap rounded-md border border-border bg-secondary px-2 py-0.5 text-xs'
// 面板 fixed + Portal 到 .app-root:面板若 absolute 挂在触发器容器里,在 AutoTable 的
// overflow-x-auto 滚动容器内会被裁剪(明细行里的下拉只露一条,实栽)。Portal 出去 + fixed 按
// 触发器 rect 定位,滚动/缩放时重算,空间不足向上翻。
const panelCls = 'max-h-60 overflow-auto rounded-md border border-border bg-popover text-popover-foreground shadow-[var(--shadow-float)]'

/** 触发器右侧图标位:默认 SVG 下箭头;可清空时 hover 换成关闭图标(靠外层 button 的 group)。 */
function TriggerIcon({ clearable, onClear }: { clearable: boolean; onClear: () => void }) {
  const chevron = <RiArrowDownSLine className="h-4 w-4 shrink-0 opacity-50" />
  if (!clearable) return chevron
  return (
    <span className="relative inline-flex h-4 w-4 shrink-0 items-center justify-center">
      <span className="inline-flex group-hover:hidden">{chevron}</span>
      <button type="button" tabIndex={-1} title="Clear" aria-label="Clear" data-testid="clear"
        onPointerDown={(e) => { e.preventDefault(); e.stopPropagation() }}
        onClick={(e) => { e.stopPropagation(); onClear() }}
        className="pointer-events-auto absolute inset-0 hidden cursor-pointer items-center justify-center border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground group-hover:inline-flex">
        <RiCloseLine className="h-3.5 w-3.5" />
      </button>
    </span>
  )
}

/** 多选树统一选择标记：展开箭头只管层级，方框只管选中，避免图标轮廓在小尺寸下粘连。 */
function SelectionMark({ checked }: { checked: boolean }) {
  return (
    <span aria-hidden="true" className={cn(
      'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border transition-colors',
      checked
        ? 'border-primary bg-primary text-primary-foreground'
        : 'border-input bg-card text-transparent',
    )}>
      {checked && <RiCheckLine className="h-3 w-3" />}
    </span>
  )
}

/** 选择族统一外壳:触发器 + 浮动面板 + 外点关闭。族内组件只提供 display(已选内容)与 panel(候选)。 */
function SelectShell({ id, display, placeholder = '请选择', clearable, onClear, open, setOpen, panel, panelClassName, panelBodyClassName, matchAnchorWidth = true, multiple, panelRole = 'listbox', stopEscapePropagation = false }: {
  id?: string
  display: ReactNode | null; placeholder?: string
  clearable: boolean; onClear: () => void
  open: boolean; setOpen: (fn: (o: boolean) => boolean) => void
  panel: ReactNode; panelClassName?: string; panelBodyClassName?: string; matchAnchorWidth?: boolean
  multiple?: boolean; panelRole?: 'listbox' | 'tree'; stopEscapePropagation?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const anchorRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const generatedId = useId()
  const triggerId = id ?? `omni-select-${generatedId}`
  const panelId = `${triggerId}-panel`
  const pendingFocus = useRef<'first' | 'last' | null>(null)
  const optionSelector = '[role="option"]:not([aria-disabled="true"]),[role="treeitem"]:not([aria-disabled="true"])'
  const focusOption = (edge: 'first' | 'last') => {
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(optionSelector) ?? [])
    items[edge === 'first' ? 0 : items.length - 1]?.focus()
  }
  const close = () => {
    setOpen(() => false)
    requestAnimationFrame(() => triggerRef.current?.focus())
  }
  const onTriggerKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const edge = e.key === 'ArrowDown' ? 'first' : 'last'
      if (open) focusOption(edge)
      else { pendingFocus.current = edge; setOpen(() => true) }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault(); setOpen((o) => !o)
    } else if (e.key === 'Escape' && open) {
      e.preventDefault(); if (stopEscapePropagation) e.stopPropagation(); close()
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && clearable) {
      e.preventDefault(); onClear()
    }
  }
  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') { e.preventDefault(); if (stopEscapePropagation) e.stopPropagation(); close(); return }
    const input = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement
    if (input && e.key !== 'ArrowDown') return
    const items = Array.from(panelRef.current?.querySelectorAll<HTMLElement>(optionSelector) ?? [])
    if (!items.length) return
    const current = (e.target as HTMLElement).closest<HTMLElement>('[role="option"],[role="treeitem"]')
    const index = current ? items.indexOf(current) : -1
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const next = e.key === 'Home' ? 0
        : e.key === 'End' ? items.length - 1
          : e.key === 'ArrowDown' ? Math.min(items.length - 1, index + 1)
            : Math.max(0, index < 0 ? items.length - 1 : index - 1)
      items[next]?.focus()
    } else if ((e.key === 'Enter' || e.key === ' ') && current) {
      e.preventDefault(); current.click()
    }
  }
  useEffect(() => {
    if (!open) return
    const h = (e: PointerEvent) => {
      const target = e.target as globalThis.Node
      const inFloatingLayer = target instanceof globalThis.Element && !!target.closest('[data-omni-floating-layer]')
      if (!ref.current?.contains(target) && !inFloatingLayer) setOpen(() => false)
    }
    document.addEventListener('pointerdown', h)
    return () => document.removeEventListener('pointerdown', h)
  }, [open, setOpen])
  useEffect(() => {
    if (!open || !pendingFocus.current) return
    const edge = pendingFocus.current
    pendingFocus.current = null
    requestAnimationFrame(() => focusOption(edge))
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={ref} className="relative">
      <div ref={anchorRef}
        className={cn(controlCls, 'group relative flex cursor-pointer items-center justify-between gap-1 text-left focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20', open && 'border-ring ring-2 ring-ring/20')}>
        <button ref={triggerRef} id={triggerId} type="button" role="combobox" aria-haspopup={panelRole}
          aria-expanded={open} aria-controls={panelId} aria-labelledby={id ? `${triggerId}-label` : undefined}
          aria-label={id ? undefined : placeholder} onKeyDown={onTriggerKeyDown} onClick={() => setOpen((o) => !o)}
          className="absolute inset-0 z-0 cursor-pointer rounded border-0 bg-transparent p-0 outline-none" />
        <span className="pointer-events-none relative z-10 flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden">
          {display ?? <span className="text-muted-foreground">{placeholder}</span>}
        </span>
        <span className="pointer-events-none relative z-10"><TriggerIcon clearable={clearable} onClear={onClear} /></span>
      </div>
      {open && (
        <FloatingLayer anchor={anchorRef.current} layerRef={panelRef}
          matchAnchorWidth={matchAnchorWidth}
          className={cn(panelCls, panelClassName ?? 'min-w-[12rem] p-1')}>
          <div id={panelId} role={panelRole} aria-multiselectable={panelRole === 'listbox' && multiple ? true : undefined}
            className={panelBodyClassName} onKeyDown={onPanelKeyDown}>
            {panel}
          </div>
        </FloatingLayer>
      )}
    </div>
  )
}

/** fn 源选项拉取(选择族共用)。失败态由调用方渲染:红字+重试,绝不降级成文本框。
 *  note = 函数随空列表带回的 notice(级联门如「请先选择耗材型号」)或 error(上游/登录失败)——
 *  调用方空态优先显示它,别一律「无匹配结果」(用户分不清 没选依赖/上游挂了/真没数据,实栽)。 */
function useFnOptions(src: FnSrc | null, term: string, ctx: Record<string, unknown>) {
  const [options, setOptions] = useState<Option[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [note, setNote] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const resolved = src ? resolveParams(src.params, term, ctx) : {}
  const depsKey = JSON.stringify(resolved)
  useEffect(() => {
    if (!src) return
    let alive = true
    setErr(null)
    callFn<unknown>(src.fn, resolved as Record<string, string>)
      .then((res) => {
        if (!alive) return
        const opts = extractOptions(res, src)
        if (opts === null) setErr(`响应里定位不到选项列表(dataPath=${src.dataPath ?? '惯例 options/rows/items'})`)
        else {
          const r = res as Record<string, unknown>
          const hint = (r?.notice as string) || (r?.error ? `选项加载失败:${r.error}` : '')
          setNote(opts.length === 0 && hint ? String(hint) : null)
          setOptions(opts)
        }
      })
      .catch((e) => { if (alive) setErr(String((e as Error).message || e)) })
    return () => { alive = false }
  }, [src?.fn, depsKey, tick]) // eslint-disable-line react-hooks/exhaustive-deps
  return { options, err, note, retry: () => setTick((t) => t + 1) }
}

/** 面板错误态(选择族共用):红字 + 重试。 */
function PanelError({ fn, err, retry }: { fn: string; err: string; retry: () => void }) {
  return (
    <div className="flex items-center gap-2 px-2 py-1.5">
      <span className={failCls}>Could not load options ({fn}): {err}</span>
      <button type="button" onClick={retry} className={retryCls}>Retry</button>
    </div>
  )
}

/** fn 源单选(enumSource {fn,...};'${term}' 出现即面板带搜索框)。
 *  onSelectFill → 选中后从 options[i].meta.<path> 回填兄弟字段(如选商品带出单价)。 */
function DynamicEnumSelect({ id, node, value, onChange, onPatch, ctx, siblingNodes }: {
  id?: string
  node: Node; value: unknown; onChange: (v: unknown) => void
  onPatch?: (patch: Record<string, unknown>) => void
  ctx?: Record<string, unknown>
  siblingNodes?: Record<string, Node>
}) {
  const src = node.enumSource as FnSrc & { onSelectFill?: Record<string, string> }
  const searchable = Object.values(src.params || {}).includes('${term}')
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [q, setQ] = useState('')
  const [labelCache, setLabelCache] = useState<Record<string, string>>({})
  useEffect(() => { const t = setTimeout(() => setQ(term), 300); return () => clearTimeout(t) }, [term])
  // 常拉(不按 open 门控):初值(代填/URL 预填)的 label 反查、级联 '${字段}' 变化重拉都靠它
  const { options, err, note, retry } = useFnOptions(src, q, ctx || {})
  const cur = String(value ?? '')
  const opts = options ?? []
  // 显示链:亲选缓存 → 预置池(quickFill/代填喂入) → 当前选项反查 → 原始值兜底
  const displayText = cur ? String(labelCache[cur] ?? seededLabels[cur] ?? opts.find((o) => o.value === cur)?.label ?? cur) : ''
  const display = cur ? <span className="min-w-0 truncate" title={displayText}>{displayText}</span> : null

  // 级联参数('${字段}')变化 → 清掉已选值(如 换类别后旧型号失效——对齐原系统级联清空)。
  // 守卫:值与级联参数【同批】变化(选型号反向带出类别 / agent 整行代填)不清——只清「参数变了、值没动」的陈旧选中。
  const baseKey = JSON.stringify(resolveParams(src.params, '', ctx || {}))
  const prevBase = useRef(baseKey)
  const prevVal = useRef(cur)
  useEffect(() => {
    const baseChanged = prevBase.current !== baseKey
    const valChanged = prevVal.current !== cur
    prevBase.current = baseKey
    prevVal.current = cur
    if (baseChanged && !valChanged && cur) onChange('')
  }, [baseKey, cur])   // eslint-disable-line react-hooks/exhaustive-deps

  const applyFill = (opt: Record<string, unknown>) => {
    if (!src.onSelectFill || !onPatch) return
    const patch: Record<string, unknown> = {}
    for (const [srcPath, dstField] of Object.entries(src.onSelectFill)) {
      const val = digPath(opt, srcPath)
      if (val !== undefined && val !== null && !Object.is(ctx?.[dstField], val)) patch[dstField] = val
    }
    if (Object.keys(patch).length) onPatch(patch)
  }
  // URL/Agent 赋值也必须走与手选相同的候选联动，不能让每个业务页另写补价 effect。
  // 仅在当前候选池找到稳定值时补全；池外值不猜测，数据源仍需提供可回查的候选。
  const selectedOption = opts.find(o => o.value === cur)
  // 整行替换不能覆盖只读派生值；可编辑的联动默认值仍允许用户手动修改。
  const fillValues = Object.values(src.onSelectFill || {}).filter(key => {
    const target = siblingNodes?.[key]
    return target?.readonly || target?.widget === 'readonly' || target?.widget === 'readonly-input'
  }).map(key => ctx?.[key])
  const fillSignature = JSON.stringify([baseKey, cur, selectedOption, src.onSelectFill, fillValues])
  const lastFilledValue = useRef('')
  useEffect(() => {
    if (selectedOption) applyFill(selectedOption)
    else if (!cur && lastFilledValue.current && src.onSelectFill && onPatch) {
      onPatch(Object.fromEntries(Object.values(src.onSelectFill).map(key => [key, undefined])))
    }
    lastFilledValue.current = cur
  }, [fillSignature]) // callbacks change with parent renders; signature prevents patch loops
  const pick = (opt: Option) => {
    onChange(opt.value)
    setLabelCache((c) => ({ ...c, [opt.value]: opt.label }))
    applyFill(opt)
    setOpen(() => false)
  }

  return (
    <SelectShell id={id} display={display} clearable={!!cur && !node.required} onClear={() => onChange('')}
      open={open} setOpen={setOpen}
      panel={err ? <PanelError fn={src.fn} err={err} retry={retry} /> : (
        <>
          {searchable && (
            <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="输入搜索…"
              className="mb-1 w-full rounded-md border border-border bg-card px-2 py-1 text-sm outline-none" />
          )}
          {options === null ? (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">加载中…</div>
          ) : opts.length === 0 ? (
            // 空态优先显示函数带回的 notice/error(级联门提示、上游失败),别一律「无匹配结果」
            note && note.startsWith('选项加载失败')
              ? <div className={`px-2 py-1.5 ${failCls}`}>{note}</div>
              : <div className="px-2 py-1.5 text-sm text-muted-foreground">{note || '无匹配结果'}</div>
          ) : opts.map((opt) => (
            <div key={opt.value} role="option" aria-selected={opt.value === cur} tabIndex={-1} onClick={() => pick(opt)}
              className={cn('cursor-pointer rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', opt.value === cur && 'bg-primary/[0.035] font-normal text-primary')}>
              {opt.label}
            </div>
          ))}
        </>
      )} />
  )
}

// ── 词汇表 v1.3:固定枚举单选 / 多选 / 级联 / 树(协议 docs/app-schema-vocabulary-design/design.md)──
// 层级源(cascade/tree)仅支持规范形状 value/label/children/isLeaf(--kind=tree 脚手保证),不做字段名重映射。

/** 只读缩进树(f.tree readonly 的展示态)。值 = 嵌套 {label, children[]},或这种节点的数组。 */
function TreeReadonly({ v, depth = 0 }: { v: unknown; depth?: number }) {
  const nodes = (Array.isArray(v) ? v : v ? [v] : []) as Array<{ label?: unknown; children?: unknown[] }>
  if (!nodes.length) return <span>—</span>
  return (
    <div className="flex flex-col gap-0.5">
      {nodes.map((n, i) => (
        <div key={i} style={{ paddingLeft: depth * 16 }}>
          <span className="text-sm">{depth > 0 && <span className="text-muted-foreground mr-1">└</span>}{String(n?.label ?? '')}</span>
          {Array.isArray(n?.children) && n.children.length > 0 && <TreeReadonly v={n.children} depth={depth + 1} />}
        </div>
      ))}
    </div>
  )
}

/** 固定枚举单选(f.select fixed/fromColumn)——shadcn Select(Radix 弹层,主题内)。
 *  Radix 规矩:SelectItem 的 value 不能是空串,「未选」由 Root value='' + placeholder 表达;
 *  清空 = hover 时 ✕ 盖在箭头位(与选择族同一惯例)。代填值不在枚举里时补显临时项,别显示成空白。 */
function EnumSelect({ id, node, value, onChange }: { id?: string; node: Node; value: unknown; onChange: (v: unknown) => void }) {
  const cur = String(value ?? '')
  const opts = (node.enum ?? []).map((o) => String(o)).filter(Boolean)
  const withCur = cur && !opts.includes(cur) ? [cur, ...opts] : opts
  return (
    <div className="group relative">
      <ShSelect value={cur} onValueChange={(v) => onChange(v)}>
        <SelectTrigger id={id} aria-label={label(node)}><SelectValue placeholder={label(node)} /></SelectTrigger>
        <SelectContent>
          {withCur.map((o) => <SelectItem key={o} value={o}>{node.labels?.[o] ?? o}</SelectItem>)}
        </SelectContent>
      </ShSelect>
      {cur && !node.required && (
        <button type="button" tabIndex={-1} title="Clear" aria-label="Clear" data-testid="clear"
          onPointerDown={(e) => { e.preventDefault(); e.stopPropagation() }}
          onClick={(e) => { e.stopPropagation(); onChange('') }}
          className="absolute right-3 top-1/2 hidden -translate-y-1/2 cursor-pointer items-center border-0 bg-card p-0 text-muted-foreground hover:text-foreground group-hover:inline-flex">
          <RiCloseLine className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  )
}

function CollapsedTags({ values, labelOf, onRemove }: {
  values: string[]; labelOf: (value: string) => string; onRemove: (value: string) => void
}) {
  const wrapRef = useRef<HTMLSpanElement>(null)
  const moreRef = useRef<HTMLButtonElement>(null)
  const [limit, setLimit] = useState(3)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const update = () => setLimit(el.clientWidth < 220 ? 1 : el.clientWidth < 320 ? 2 : 3)
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => {
      const target = e.target as globalThis.Node
      const inLayer = target instanceof globalThis.Element && !!target.closest('[data-omni-tag-overflow]')
      if (!moreRef.current?.contains(target) && !inLayer) setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [open])
  const shown = values.slice(0, Math.min(3, limit))
  const hidden = values.slice(shown.length)
  return (
    <span ref={wrapRef} className="flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-hidden">
      {shown.map((v) => (
        <span key={v} className="inline-flex max-w-40 shrink items-center gap-0.5 rounded bg-secondary px-1.5 py-0.5 text-xs">
          <span className="truncate">{labelOf(v)}</span>
          <button type="button" tabIndex={-1} title="移除" aria-label={`移除 ${labelOf(v)}`}
            onClick={(e) => { e.stopPropagation(); onRemove(v) }}
            className="pointer-events-auto inline-flex shrink-0 cursor-pointer border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground">
            <RiCloseLine className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ))}
      {hidden.length > 0 && (
        <>
          <button ref={moreRef} type="button" tabIndex={-1} aria-haspopup="dialog" aria-expanded={open}
            onClick={(e) => { e.stopPropagation(); setOpen((v) => !v) }}
            className="pointer-events-auto shrink-0 cursor-pointer rounded border-0 bg-secondary px-1.5 py-0.5 text-xs text-muted-foreground hover:text-foreground">
            +{hidden.length}
          </button>
          {open && (
            <FloatingLayer anchor={moreRef.current} matchAnchorWidth={false} align="end"
              className="max-w-64 rounded-md border border-border bg-popover p-2 text-popover-foreground shadow-[var(--shadow-float)]">
              <div data-omni-tag-overflow role="dialog" aria-label="其余已选项" className="flex flex-wrap gap-1">
                {hidden.map((v) => <span key={v} className="rounded bg-secondary px-1.5 py-0.5 text-xs">{labelOf(v)}</span>)}
              </div>
            </FloatingLayer>
          )}
        </>
      )}
    </span>
  )
}

/** 多选(f.multiSelect):chips 在触发器框内(单 chip × 摘除),面板勾选;来源 fixed(items.enum)或 fn 源。 */
function MultiSelect({ id, node, value, onChange, ctx }: {
  id?: string; node: Node; value: unknown; onChange: (v: unknown) => void; ctx?: Record<string, unknown>
}) {
  const src = node.enumSource && 'fn' in node.enumSource ? (node.enumSource as FnSrc) : null
  const searchable = !!src && Object.values(src.params || {}).includes('${term}')
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [q, setQ] = useState('')
  const [labelCache, setLabelCache] = useState<Record<string, string>>({})
  useEffect(() => { const t = setTimeout(() => setQ(term), 300); return () => clearTimeout(t) }, [term])
  const fetched = useFnOptions(open ? src : null, q, ctx || {})
  const fixed: Option[] = ((node.items?.enum ?? []) as (string | number)[]).map((o) => ({ value: String(o), label: node.labels?.[String(o)] ?? String(o) }))
  const opts = src ? (fetched.options ?? []) : fixed
  const selected = (Array.isArray(value) ? value : []).map(String)
  const labelOf = (v: string) => labelCache[v] ?? seededLabels[v] ?? opts.find((o) => o.value === v)?.label ?? node.labels?.[v] ?? v
  const toggle = (o: Option | string) => {
    const v = typeof o === 'string' ? o : o.value
    if (typeof o !== 'string') setLabelCache((c) => ({ ...c, [o.value]: o.label }))
    onChange(selected.includes(v) ? selected.filter((x) => x !== v) : [...selected, v])
  }
  const display = selected.length === 0 ? null : <CollapsedTags values={selected} labelOf={labelOf} onRemove={toggle} />
  return (
    <SelectShell id={id} display={display} clearable={selected.length > 0} onClear={() => onChange([])}
      open={open} setOpen={setOpen} multiple
      panel={src && fetched.err ? <PanelError fn={src.fn} err={fetched.err} retry={fetched.retry} /> : (
        <>
          {searchable && (
            <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="输入搜索…"
              className="mb-1 w-full rounded-md border border-border bg-card px-2 py-1 text-sm outline-none" />
          )}
          {src && fetched.options === null ? (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">加载中…</div>
          ) : opts.length === 0 ? (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">无选项</div>
          ) : opts.map((o) => (
            <div key={o.value} role="option" aria-selected={selected.includes(o.value)} tabIndex={-1} onClick={() => toggle(o)}
              className={cn(
                'flex cursor-pointer items-center rounded-sm px-2 py-1.5 text-sm font-normal outline-none focus:bg-accent',
                selected.includes(o.value)
                  ? 'bg-primary/[0.035] text-primary hover:bg-primary/[0.035]'
                  : 'hover:bg-accent hover:text-foreground',
              )}>
              {o.label}
            </div>
          ))}
        </>
      )} />
  )
}

/** 级联选择器(f.cascade):面板逐列下钻。lazy 每列 callFn(fn,{parent});whole 一次拉整树走 children。
 *  点到叶子(isLeaf / 无 children / 下一级为空)即提交:emit 'leaf'=末级值,'path'=整条值数组。 */
function CascadeSelect({ id, node, value, onChange, ctx }: {
  id?: string; node: Node; value: unknown; onChange: (v: unknown) => void; ctx?: Record<string, unknown>
}) {
  const src = node.enumSource as (FnSrc & { mode?: string; emit?: string })
  const mode = src.mode ?? 'lazy'
  const emit = src.emit ?? 'leaf'
  const [open, setOpen] = useState(false)
  const [cols, setCols] = useState<Option[][]>([])
  const [path, setPath] = useState<Option[]>([])
  const [labelCache, setLabelCache] = useState('')   // 提交后收起时显示的路径文案
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const fetchLevel = async (parent: string): Promise<Option[]> => {
    const base = resolveParams(src.params, '', ctx || {})
    const res = await callFn<unknown>(src.fn, { ...base, parent } as Record<string, string>)
    const opts = extractOptions(res, src)
    if (opts === null) throw new Error(`响应里定位不到选项列表(dataPath=${src.dataPath ?? '惯例 options/rows/items'})`)
    return opts
  }
  const setOpenAnd = (fn: (o: boolean) => boolean) => {
    const next = fn(open)
    setOpen(next)
    if (next && !cols.length) {
      setBusy(true); setErr(null)
      fetchLevel('').then((r) => setCols([r])).catch((e) => setErr(String((e as Error).message || e))).finally(() => setBusy(false))
    }
  }
  const commit = (p: Option[]) => {
    onChange(emit === 'path' ? p.map((x) => x.value) : p[p.length - 1].value)
    setLabelCache(p.map((x) => x.label).join(' / '))
    setOpen(false)
  }
  const pick = async (colIdx: number, opt: Option) => {
    const newPath = [...path.slice(0, colIdx), opt]
    setPath(newPath)
    let kids: Option[] = []
    if (mode === 'whole') kids = (opt.children as Option[] | undefined) ?? []
    else if (opt.isLeaf !== true) {
      setBusy(true); setErr(null)
      try { kids = await fetchLevel(opt.value) }
      catch (e) { setErr(String((e as Error).message || e)); return } // A failed read is not an empty/leaf result.
      finally { setBusy(false) }
    }
    if (!kids.length) { commit(newPath); return }
    setCols([...cols.slice(0, colIdx + 1), kids])
  }
  const display = (labelCache || (Array.isArray(value) ? value.length : String(value ?? '')))
    ? <span className="truncate">{labelCache || (Array.isArray(value) ? value.map(String).join(' / ') : String(value ?? ''))}</span>
    : null
  return (
    <SelectShell id={id} display={display} clearable={!!display && !node.required}
      onClear={() => { onChange(emit === 'path' ? [] : ''); setPath([]); setLabelCache('') }}
      open={open} setOpen={setOpenAnd} matchAnchorWidth={false}
      panelClassName="min-w-[18rem] max-w-[min(42rem,calc(100vw-1rem))] overflow-x-auto overflow-y-hidden p-0"
      panelBodyClassName="flex min-w-max"
      panel={err ? <PanelError fn={src.fn} err={err} retry={() => {
        setPath([]); setCols([]); setErr(null); setBusy(true)
        fetchLevel('').then(r => setCols([r])).catch(e => setErr(String((e as Error).message || e))).finally(() => setBusy(false))
      }} /> : (
        <>
          {cols.length === 0 && <div className="px-3 py-2 text-sm text-muted-foreground">{busy ? '加载中…' : '无选项'}</div>}
          {cols.map((colOpts, ci) => (
            <div key={ci} className="max-h-60 min-w-[9rem] overflow-auto border-r border-border p-1 last:border-r-0">
              {colOpts.map((o) => (
                <div key={o.value} role="option" aria-selected={path[ci]?.value === o.value} tabIndex={-1} onClick={() => pick(ci, o)}
                  className={cn('flex cursor-pointer items-center justify-between gap-2 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', path[ci]?.value === o.value && 'bg-primary/[0.035] font-normal text-primary')}>
                  {o.label}
                  {(mode === 'whole' ? Array.isArray(o.children) && (o.children as Option[]).length > 0 : o.isLeaf !== true) && <RiArrowDownSLine className="h-3.5 w-3.5 -rotate-90 opacity-50" />}
                </div>
              ))}
            </div>
          ))}
        </>
      )} />
  )
}

/** 树选择器(f.tree):面板内展开树挑节点。lazy 首次展开某节点拉其子层;
 *  multiple=false 点节点即选中收起,true 勾选多个(存值数组)。
 *  搜索态(可选):api.params 声明 '${term}' 即面板顶部出搜索框(与 fn 单选同款交互)——
 *  输入词 → callFn({...params(term), parent:''}) 拿【打平的命中列表】直接挑(函数负责搜哪些层/拼路径 label),
 *  清空词回到逐层树。命中项可为非叶(值语义由函数与消费方约定,如 p:<code> 表整枝)。
 *  leafOnly(可选):只许挑叶子(如叶=库存行的树,提交值必须是叶值)——点非叶=展开/收起。
 *  级联('${字段}')参数变化 → 整树重置重拉(地点树跟着城市切,别停在旧城市的树)。 */
function TreeSelect({ id, node, value, onChange, ctx }: {
  id?: string; node: Node; value: unknown; onChange: (v: unknown) => void; ctx?: Record<string, unknown>
}) {
  const src = node.enumSource as (FnSrc & { mode?: string; multiple?: boolean; leafOnly?: boolean })
  const mode = src.mode ?? 'lazy'
  const multiple = src.multiple === true
  const leafOnly = src.leafOnly === true                           // 只许挑叶子(如库存行树):点非叶=展开/收起
  const searchable = Object.values(src.params || {}).includes('${term}')
  const [open, setOpen] = useState(false)
  const [roots, setRoots] = useState<Option[] | null>(null)
  const [kids, setKids] = useState<Record<string, Option[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [labelCache, setLabelCache] = useState<Record<string, string>>({})
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null)            // 函数随空列表带回的 notice/error(空态显示它)
  const [term, setTerm] = useState('')
  const [q, setQ] = useState('')                                   // 防抖后的检索词
  const [hitQuery, setHitQuery] = useState('')
  const [hits, setHits] = useState<Option[] | null>(null)          // 搜索命中(null=非搜索态)
  const [searchErr, setSearchErr] = useState<string | null>(null)  // 搜索失败别吞面板(要留住搜索框)
  useEffect(() => { const t = setTimeout(() => setQ(term.trim()), 300); return () => clearTimeout(t) }, [term])

  const fetchLevel = async (parent: string, searchTerm = ''): Promise<Option[]> => {
    const base = resolveParams(src.params, searchTerm, ctx || {})
    const res = await callFn<unknown>(src.fn, { ...base, parent } as Record<string, string>)
    const opts = extractOptions(res, src)
    if (opts === null) throw new Error(`Options missing from response(dataPath=${src.dataPath ?? 'options/rows/items'})`)
    const r = res as Record<string, unknown>
    const hint = (r?.notice as string) || (r?.error ? `Unable to load options: ${r.error}` : '')
    setNote(opts.length === 0 && hint ? String(hint) : null)
    return opts
  }
  // 级联参数('${字段}')变化 → 整树作废重置(如 借用地点树跟着 城市 切换;不重置就是旧城市的树,实栽风险)
  const baseKey = JSON.stringify(resolveParams(src.params, '', ctx || {}))
  const prevBaseKey = useRef(baseKey)
  useEffect(() => {
    if (prevBaseKey.current === baseKey) return
    prevBaseKey.current = baseKey
    setKids({}); setExpanded({}); setHits(null)
    if (open) {
      setBusy(true); setErr(null)
      fetchLevel('').then(setRoots).catch((e) => setErr(String((e as Error).message || e))).finally(() => setBusy(false))
    } else {
      setRoots(null)   // 收起状态只作废,下次打开再拉
    }
  }, [baseKey])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!searchable) return
    if (!q) { setHits(null); setSearchErr(null); return }
    let dead = false
    setBusy(true); setSearchErr(null)
    fetchLevel('', q)
      .then((r) => { if (!dead) { setHits(r); setHitQuery(q) } })
      .catch((e) => { if (!dead) { setHits([]); setHitQuery(q); setSearchErr(String((e as Error).message || e)) } })
      .finally(() => { if (!dead) setBusy(false) })
    return () => { dead = true }
  }, [q])   // eslint-disable-line react-hooks/exhaustive-deps
  const setOpenAnd = (fn: (o: boolean) => boolean) => {
    const next = fn(open)
    setOpen(next)
    if (next && roots === null) {
      setBusy(true); setErr(null)
      fetchLevel('').then(setRoots).catch((e) => setErr(String((e as Error).message || e))).finally(() => setBusy(false))
    }
  }
  const toggleExpand = async (o: Option) => {
    const v = o.value
    if (expanded[v]) { setExpanded({ ...expanded, [v]: false }); return }
    if (mode === 'lazy' && !kids[v] && o.isLeaf !== true) {
      setBusy(true); setErr(null)
      try { const c = await fetchLevel(v); setKids((k) => ({ ...k, [v]: c })) }
      catch (e) { setErr(String((e as Error).message || e)) }
      finally { setBusy(false) }
    }
    setExpanded({ ...expanded, [v]: true })
  }
  const selected = multiple ? (Array.isArray(value) ? value : []).map(String) : [String(value ?? '')].filter(Boolean)
  const pick = (o: Option) => {
    if (leafOnly && hasKids(o)) { toggleExpand(o); return }   // 只叶可选:点非叶等于点展开(whole 看 children,lazy 看 isLeaf)
    setLabelCache((c) => ({ ...c, [o.value]: o.label }))
    if (multiple) {
      onChange(selected.includes(o.value) ? selected.filter((x) => x !== o.value) : [...selected, o.value])
    } else { onChange(o.value); setOpen(false); if (id) requestAnimationFrame(() => document.getElementById(id)?.focus()) }
  }
  const childrenOf = (o: Option): Option[] =>
    mode === 'whole' ? ((o.children as Option[] | undefined) ?? []) : (kids[o.value] ?? [])
  const hasKids = (o: Option) =>
    mode === 'whole' ? childrenOf(o).length > 0 : o.isLeaf !== true
  const renderNodes = (list: Option[], depth: number): JSX.Element[] => list.flatMap((o) => [
    <div key={o.value} role="treeitem" aria-level={depth + 1} aria-selected={selected.includes(o.value)}
      aria-expanded={hasKids(o) ? !!expanded[o.value] : undefined} tabIndex={-1} style={{ paddingLeft: depth * 16 + 4 }}
      onClick={() => pick(o)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' && hasKids(o) && !expanded[o.value]) { e.preventDefault(); e.stopPropagation(); toggleExpand(o) }
        if (e.key === 'ArrowLeft' && hasKids(o) && expanded[o.value]) { e.preventDefault(); e.stopPropagation(); toggleExpand(o) }
      }}
      className={cn('flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', selected.includes(o.value) && 'bg-primary/[0.035] font-normal text-primary')}>
      {/* 展开热区:h-6 w-6 + hover 底色——裸箭头没人知道能点(用户实测点名) */}
      <span title={hasKids(o) ? (expanded[o.value] ? 'Collapse' : 'Expand') : undefined}
        className={`-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground ${hasKids(o) ? 'cursor-pointer hover:bg-muted hover:text-foreground' : ''}`}
        onClick={(e) => { e.stopPropagation(); if (hasKids(o)) toggleExpand(o) }}>
        {hasKids(o) ? <RiArrowDownSLine className={`h-4 w-4 ${expanded[o.value] ? '' : '-rotate-90'}`} /> : null}
      </span>
      {multiple && <SelectionMark checked={selected.includes(o.value)} />}
      <span className="flex-1">{o.label}</span>
    </div>,
    ...(expanded[o.value] ? renderNodes(childrenOf(o), depth + 1) : []),
  ])
  const display = selected.length ? <span className="truncate">{selected.map((v) => seededLabels[v] ?? labelCache[v] ?? v).join(', ')}</span> : null
  // 搜索态:打平命中列表(函数已拼好路径 label);浏览态:逐层树。搜索失败只红字提示,搜索框留在原地。
  // Never keyboard-select stale roots/results while a new search is pending.
  const body = searchable && term.trim() && (term.trim() !== q || hitQuery !== q)
    ? <div className="px-2 py-1.5 text-sm text-muted-foreground">Searching…</div>
    : searchable && q
    ? (hits === null
        ? <div className="px-2 py-1.5 text-sm text-muted-foreground">Searching…</div>
        : searchErr
          ? <div className={`px-2 py-1.5 ${failCls}`}>Search failed: {searchErr}</div>
          : hits.length === 0
            ? <div className="px-2 py-1.5 text-sm text-muted-foreground">{note || 'No matching options'}</div>
            : <>{hits.map((o) => (
                <div key={o.value} role="treeitem" aria-selected={selected.includes(o.value)} tabIndex={-1} onClick={() => pick(o)}
                  className={cn('cursor-pointer rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', selected.includes(o.value) && 'bg-primary/[0.035] font-normal text-primary')}>
                  {multiple && <span className="mr-1 inline-flex"><SelectionMark checked={selected.includes(o.value)} /></span>}
                  {o.label}
                </div>
              ))}</>)
    : (roots === null
        ? <div className="px-2 py-1.5 text-sm text-muted-foreground">{busy ? 'Loading…' : ''}</div>
        : roots.length === 0
          ? <div className="px-2 py-1.5 text-sm text-muted-foreground">{note || 'No options configured'}</div>
          : <>{renderNodes(roots, 0)}</>)
  return (
    <SelectShell id={id} display={display} placeholder={`Select ${node.title || "an option"}`} clearable={!!selected.length && !node.required}
      onClear={() => onChange(multiple ? [] : '')}
      open={open} setOpen={setOpenAnd} stopEscapePropagation panelRole="tree" panelClassName="w-full min-w-[14rem] p-1"
      panel={err ? <PanelError fn={src.fn} err={err} retry={() => { setRoots(null); setErr(null); setOpenAnd(() => true) }} /> : (
        <>
          {searchable && (
            <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Search…" aria-label="Search options"
              className="mb-1 w-full rounded-md border border-border bg-card px-2 py-1 text-sm outline-none" />
          )}
          {body}
        </>
      )} />
  )
}

// ── 业务组件(预设:基础选择族 + corp API 函数;调研 docs/person-dept-business-components-research.md)──

/** 头像:有 url 用图,没有(test 环境无照片)用姓名首字圆片兜底。 */
function AvatarDot({ src, name, size = 5 }: { src?: string; name: string; size?: number }) {
  const cls = size === 4 ? 'h-4 w-4 text-[9px]' : 'h-5 w-5 text-[10px]'
  return src
    ? <img src={src} alt="" className={`${cls} shrink-0 rounded-full object-cover`} />
    : <span className={`${cls} flex shrink-0 items-center justify-center rounded-full bg-primary/15 font-medium text-primary`}>
        {(name || '?').slice(0, 1)}
      </span>
}

/** 选项引用对象(存储组件化):业务组件字段的值形态——选中那一刻把展示数据(label/头像/路径…)
 *  一起存进值里,渲染零接口零闪现。裸 username/code 字符串(存量数据/agent 只填 value)自动包一层。 */
type OptRef = { value: string; label?: string; [k: string]: unknown }
function asRefs(v: unknown, multiple: boolean): OptRef[] {
  const arr = multiple ? (Array.isArray(v) ? v : []) : (v == null || v === '' ? [] : [v])
  return arr
    .map((x) => (x && typeof x === 'object' ? ({ ...(x as OptRef) }) : { value: String(x) }))
    .filter((r) => r.value)
}

/** Shared label lookup for person/dept. Retry transient failures; reconcile into the
 * latest selection so a late response never restores a manually removed item.
 * Only missing labels are hydrated; external identities remain the source of truth. */
function useReferenceLabels(selected: OptRef[], src: FnSrc, param: 'usernames' | 'codes',
  hydrate: (current: OptRef[], options: Map<string, Option>) => void) {
  const latest = useRef({ selected, hydrate }); latest.current = { selected, hydrate }
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const missingKey = selected.filter(r => !r.label).map(r => r.value).sort().join(',')
  useEffect(() => {
    setError(null)
    if (!missingKey) return
    let alive = true
    callFn<Record<string, unknown>>(src.fn, { [param]: missingKey }).then(result => {
      if (!alive) return
      const options = extractOptions(result, src)
      if (options === null) throw new Error('响应里定位不到选项列表')
      const byValue = new Map(options.map(o => [o.value, o]))
      const current = latest.current.selected
      const unresolved = current.filter(r => !r.label && !byValue.has(r.value))
      if (unresolved.length) setError('Selected accounts not found: ' + unresolved.map(r => r.value).join(', '))
      if (current.some(r => !r.label && byValue.has(r.value))) latest.current.hydrate(current, byValue)
    }).catch(e => { if (alive) setError(String(e?.message || e)) })
    return () => { alive = false }
  }, [missingKey, src.fn, param, attempt])
  return { error, retry: () => setAttempt(n => n + 1) }
}

/** 人员选择(f.person):可检索(姓名/拼音/username);下拉项 = 头像+姓名+username(+部门路径副行);
 *  选中 = 胶囊(头像+姓名),单选多选同款胶囊形态(单选就一枚)。
 *  值 = 选项引用对象 {value:username,label:姓名,avatar,org}——选中即存展示数据;
 *  初值缺 label(agent 代填裸 username)时反查一次并【回写】,下次渲染就不再打接口。
 *  onSelectFill → 选中后从选项(含 meta,如 org)回填兄弟字段(如选人带出所在部门);清空/移除同步清兄弟字段。
 *  「谁在搜」由函数从登录态取(auth 通道),组件只传检索词。 */
function PersonSelect({ id, node, value, onChange, onPatch, ctx }: {
  id?: string
  node: Node; value: unknown; onChange: (v: unknown) => void
  onPatch?: (patch: Record<string, unknown>) => void
  ctx?: Record<string, unknown>
}) {
  const src = node.enumSource as FnSrc & { onSelectFill?: Record<string, string> }
  const multiple = node.type === 'array'
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(term), 300); return () => clearTimeout(t) }, [term])
  const fetched = useFnOptions(open ? src : null, q, ctx || {})
  const selected = asRefs(value, multiple)
  const values = selected.map((r) => r.value)
  const emit = (refs: OptRef[]) => onChange(multiple ? refs : (refs[0] ?? null))

  const lookup = useReferenceLabels(selected, src, 'usernames', (current, options) => {
    emit(current.map(s => {
      const o = s.label ? null : options.get(s.value)
      return o ? { ...s, label: o.label, ...((o.meta as Record<string, unknown>) || {}) } : s
    }))
    if (!multiple) {
      const option = options.get(current[0]?.value ?? '')
      if (option) applyFill(option)
    }
  })

  // onSelectFill:从选项(meta 展平,顶层优先)回填兄弟字段;传 null = 清空(移除人员时部门跟着清)。
  const applyFill = (o: Option | null) => {
    if (!src.onSelectFill || !onPatch) return
    const flat: Record<string, unknown> = o ? { ...((o.meta as Record<string, unknown>) || {}), ...o } : {}
    const patch: Record<string, unknown> = {}
    for (const [srcPath, dstField] of Object.entries(src.onSelectFill)) {
      const val = o ? digPath(flat, srcPath) : ''
      patch[dstField] = val ?? ''
    }
    if (Object.keys(patch).length) onPatch(patch)
  }
  const pick = (o: Option) => {
    const m = (o.meta as Record<string, unknown>) || {}
    const ref: OptRef = { value: o.value, label: o.label, avatar: (m.avatar as string) || '', org: (m.org as string) || '' }
    if (multiple) {
      emit(values.includes(o.value) ? selected.filter((r) => r.value !== o.value) : [...selected, ref])
      applyFill(o)
    } else { emit([ref]); applyFill(o); setOpen(false) }
  }
  const remove = (v: string) => {
    const rest = selected.filter((r) => r.value !== v)
    emit(rest)
    if (!rest.length) applyFill(null)
  }

  const display = selected.length === 0 ? null : (
    <>
      {selected.map((r) => (
        <span key={r.value} className="inline-flex items-center gap-1 rounded-full bg-secondary py-0.5 pl-0.5 pr-1.5 text-xs">
          <AvatarDot src={r.avatar as string} name={r.label || r.value} size={4} />
          {r.label || r.value}
          <button type="button" tabIndex={-1} title="Remove" aria-label={`Remove ${r.label || r.value}`}
            onClick={(e) => { e.stopPropagation(); remove(r.value) }}
            className="pointer-events-auto inline-flex cursor-pointer border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground">
            <RiCloseLine className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ))}
    </>
  )
  return (
    <><SelectShell id={id} display={display} placeholder="Search people…" clearable={selected.length > 0 && !node.required}
      onClear={() => { emit([]); applyFill(null) }} open={open} setOpen={setOpen}
      multiple={multiple}
      panel={fetched.err ? <PanelError fn={src.fn} err={fetched.err} retry={fetched.retry} /> : (
        <>
          <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} aria-label="Search people" placeholder="Search by name or email…"
            className="mb-1 w-full rounded-md border border-border bg-card px-2 py-1 text-sm outline-none" />
          {fetched.options === null ? (
            <div className="px-2 py-1.5 text-sm text-muted-foreground">Loading people…</div>
          ) : fetched.options.length === 0 ? (
            // 空词时接口若给默认推荐(按关系),上面 map 自然展示;真空结果分两种文案——
            // 没输词=引导(别喊"无匹配"误导),输了词=确实无匹配
            <div className="px-2 py-1.5 text-sm text-muted-foreground">{q ? 'No matching people' : 'Search by name or email'}</div>
          ) : fetched.options.map((o) => {
            const m = (o.meta as { avatar?: string; org?: string; username?: string }) || {}
            return (
              <div key={o.value} role="option" aria-selected={values.includes(o.value)} tabIndex={-1} onClick={() => pick(o)}
                className={cn('flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', values.includes(o.value) && 'bg-primary/[0.035] font-normal text-primary')}>
                <AvatarDot src={m.avatar} name={o.label} />
                <span className="shrink-0">{o.label}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{m.username || o.value}</span>
                {m.org && <span className="min-w-0 flex-1 truncate text-right text-[11px] text-muted-foreground/80">{m.org}</span>}
              </div>
            )
          })}
        </>
      )} />
      {lookup.error && <PanelError fn={src.fn} err={lookup.error} retry={lookup.retry} />}</>
  )
}

type DeptOptMeta = { fullPath?: string; leader?: string; leaderUsername?: string }

/** 部门选择(f.dept):树浏览(item=部门名+负责人,lazy 逐层)+ 面板顶搜索(结果显示全路径+负责人);
 *  值 = 选项引用对象 {value:code,label:部门名,path,leader,leaderUsername}——选中即存展示数据,
 *  渲染零接口;初值缺 label(存量裸 code/agent 代填)经 ?codes= 反查补全并【回写】。multiple 勾选多个。 */
function DeptSelect({ id, node, value, onChange, ctx }: {
  id?: string; node: Node; value: unknown; onChange: (v: unknown) => void; ctx?: Record<string, unknown>
}) {
  const src = node.enumSource as (FnSrc & { multiple?: boolean })
  const multiple = node.type === 'array'
  const [open, setOpen] = useState(false)
  const [term, setTerm] = useState('')
  const [q, setQ] = useState('')
  useEffect(() => { const t = setTimeout(() => setQ(term), 300); return () => clearTimeout(t) }, [term])
  const [roots, setRoots] = useState<Option[] | null>(null)
  const [kids, setKids] = useState<Record<string, Option[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [searchOpts, setSearchOpts] = useState<Option[] | null>(null)
  const retryRequest = useRef<(() => void) | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const fetchOpts = async (params: Record<string, string>): Promise<Option[]> => {
    const res = await callFn<Record<string, unknown>>(src.fn, params)
    const opts = extractOptions(res, src)
    if (opts === null) throw new Error('响应里定位不到选项列表')
    return opts
  }
  const setOpenAnd = (fn: (o: boolean) => boolean) => {
    const next = fn(open)
    setOpen(next)
    if (next && roots === null) {
      setBusy(true); setErr(null)
      const load = () => {
        setBusy(true); setErr(null)
        fetchOpts({ parent: '' }).then(setRoots).catch(e => { setErr(String(e.message || e)); retryRequest.current = load }).finally(() => setBusy(false))
      }
      load()
    }
  }
  // 搜索模式:q 一变就拉平铺结果(带全路径)
  useEffect(() => {
    if (!open || !q) { setSearchOpts(null); return }
    let alive = true
    setBusy(true); setErr(null)
    const search = () => {
      setBusy(true); setErr(null); setSearchOpts(null)
      fetchOpts({ q })
        .then((r) => { if (alive) setSearchOpts(r) })
        .catch((e) => { if (alive) { setErr(String(e.message || e)); retryRequest.current = search } })
        .finally(() => { if (alive) setBusy(false) })
    }
    search()
    return () => { alive = false }
  }, [open, q]) // eslint-disable-line react-hooks/exhaustive-deps

  const selected = asRefs(value, multiple)
  const values = selected.map((r) => r.value)
  const emit = (refs: OptRef[]) => onChange(multiple ? refs : (refs[0] ?? null))

  const lookup = useReferenceLabels(selected, src, 'codes', (current, options) => {
    emit(current.map(s => {
      const o = s.label ? null : options.get(s.value)
      if (!o) return s
      const m = (o.meta as DeptOptMeta) || {}
      return { ...s, label: o.label, path: m.fullPath || '', leader: m.leader || '', leaderUsername: m.leaderUsername || '' }
    }))
  })

  const pick = (o: Option) => {
    const m = (o.meta as DeptOptMeta) || {}
    const ref: OptRef = { value: o.value, label: o.label, path: m.fullPath || '', leader: m.leader || '', leaderUsername: m.leaderUsername || '' }
    if (multiple) {
      emit(values.includes(o.value) ? selected.filter((r) => r.value !== o.value) : [...selected, ref])
    } else { emit([ref]); setOpen(false) }
  }
  const toggleExpand = async (o: Option) => {
    const v = o.value
    if (expanded[v]) { setExpanded({ ...expanded, [v]: false }); return }
    if (!kids[v] && o.isLeaf !== true) {
      setBusy(true); setErr(null)
      try { const c = await fetchOpts({ parent: v }); setKids((k) => ({ ...k, [v]: c })) }
      catch (e) { setErr(String((e as Error).message || e)); retryRequest.current = () => { void toggleExpand(o) }; return }
      finally { setBusy(false) }
    }
    setExpanded({ ...expanded, [v]: true })
  }
  const renderNodes = (list: Option[], depth: number): JSX.Element[] => list.flatMap((o) => [
    <div key={o.value} role="treeitem" aria-level={depth + 1} aria-selected={values.includes(o.value)}
      aria-expanded={o.isLeaf !== true ? !!expanded[o.value] : undefined} tabIndex={-1}
      style={{ paddingLeft: depth * 16 + 4 }} onClick={() => pick(o)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight' && o.isLeaf !== true && !expanded[o.value]) { e.preventDefault(); e.stopPropagation(); toggleExpand(o) }
        if (e.key === 'ArrowLeft' && o.isLeaf !== true && expanded[o.value]) { e.preventDefault(); e.stopPropagation(); toggleExpand(o) }
      }}
      className={cn('flex cursor-pointer items-center gap-1 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', values.includes(o.value) && 'bg-primary/[0.035] font-normal text-primary')}>
      <span title={o.isLeaf !== true ? (expanded[o.value] ? '收起' : '展开') : undefined}
        className={`-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground ${o.isLeaf !== true ? 'cursor-pointer hover:bg-muted hover:text-foreground' : ''}`}
        onClick={(e) => { e.stopPropagation(); if (o.isLeaf !== true) toggleExpand(o) }}>
        {o.isLeaf !== true ? <RiArrowDownSLine className={`h-4 w-4 ${expanded[o.value] ? '' : '-rotate-90'}`} /> : null}
      </span>
      {multiple && <SelectionMark checked={values.includes(o.value)} />}
      <span className="min-w-0 flex-1 truncate">{o.label}</span>
      {((o.meta as DeptOptMeta) || {}).leader && (
        <span className="shrink-0 pl-2 text-[11px] text-muted-foreground/80"
          >{((o.meta as DeptOptMeta) || {}).leader}</span>
      )}
    </div>,
    ...(expanded[o.value] ? renderNodes(kids[o.value] ?? [], depth + 1) : []),
  ])

  const display = selected.length === 0 ? null : (
    <>
      {selected.map((r) => (
        <span key={r.value} title={(r.path as string) || r.label || r.value}
          className="inline-flex items-center gap-0.5 rounded-md bg-secondary px-1.5 py-0.5 text-xs">
          {r.label || r.value}
          <button type="button" tabIndex={-1} title="移除" aria-label={`移除 ${r.label || r.value}`}
            onClick={(e) => { e.stopPropagation(); emit(selected.filter((x) => x.value !== r.value)) }}
            className="pointer-events-auto inline-flex cursor-pointer border-0 bg-transparent p-0 text-muted-foreground hover:text-foreground">
            <RiCloseLine className="h-3 w-3" aria-hidden="true" />
          </button>
        </span>
      ))}
    </>
  )
  return (
    <><SelectShell id={id} display={display} placeholder="选择部门…" clearable={selected.length > 0 && !node.required}
      onClear={() => onChange(multiple ? [] : '')} open={open} setOpen={setOpenAnd}
      multiple={multiple} panelRole="tree" panelClassName="w-full min-w-[16rem] p-1"
      panel={err ? <PanelError fn={src.fn} err={err} retry={() => retryRequest.current?.()} /> : (
        <>
          <input autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder="搜索部门(结果显示全路径)…"
            className="mb-1 w-full rounded-md border border-border bg-card px-2 py-1 text-sm outline-none" />
          {q ? (
            searchOpts === null ? <div className="px-2 py-1.5 text-sm text-muted-foreground">搜索中…</div>
            : searchOpts.length === 0 ? <div className="px-2 py-1.5 text-sm text-muted-foreground">无匹配部门</div>
            : searchOpts.map((o) => {
                const m = (o.meta as DeptOptMeta) || {}
                return (
                  <div key={o.value} role="treeitem" aria-selected={values.includes(o.value)} tabIndex={-1} onClick={() => pick(o)}
                    className={cn('cursor-pointer rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent focus:bg-accent', values.includes(o.value) && 'bg-primary/[0.035] font-normal text-primary')}>
                    <div className="flex items-center gap-2">
                      <span className="min-w-0 flex-1 truncate">{o.label}</span>
                      {m.leader && <span className="shrink-0 text-[11px] text-muted-foreground/80">{m.leader}</span>}
                    </div>
                    <div className="truncate text-[11px] text-muted-foreground/80">{m.fullPath || o.label}</div>
                  </div>
                )
              })
          ) : (
            roots === null ? <div className="px-2 py-1.5 text-sm text-muted-foreground">{busy ? '加载中…' : ''}</div>
            : roots.length === 0 ? <div className="px-2 py-1.5 text-sm text-muted-foreground">无部门数据</div>
            : renderNodes(roots, 0)
          )}
        </>
      )} />
      {lookup.error && <PanelError fn={src.fn} err={lookup.error} retry={lookup.retry} />}</>
  )
}

/** 日期区间(widget:'daterange',f.dateRange):渲染件在 ui/daterange.tsx(shadcn Range Picker
 *  形态:按钮触发+双月日历弹层+预设档列)。值协议真源在 schema.ts DATE_RANGE_PRESETS。 */
function DateRangeInput({ id, value, onChange }: { id?: string; value: string; onChange: (v: unknown) => void }) {
  return <DateRangePicker id={id} value={value} onChange={onChange} />
}

/** ctx=本视图(或本行)的全部当前值——级联占位 '${字段}' 从这里取。AutoObject/AutoTable 自动传,手用可省。
 *  onPatch=选中下拉后回填兄弟字段的通道(onSelectFill 用)。AutoObject 传"整行/整对象合并"版本,AutoTable 传"该行合并"版本。 */
export function AutoInput({ id, node, value, onChange, onPatch, ctx, siblingNodes, inputProps }: {
  id?: string; node: Node; value: unknown; onChange: (v: unknown) => void
  onPatch?: (patch: Record<string, unknown>) => void
  ctx?: Record<string, unknown>
  /** 同层字段声明，供联动区分只读派生值与可编辑默认值。AutoObject/AutoTable 自动传入。 */
  siblingNodes?: Record<string, Node>
  inputProps?: import("react").InputHTMLAttributes<HTMLInputElement>
}) {
  // 只读禁用输入框(widget:'readonly-input'):表单里"占位但不可改"的字段(如选人自动带出的部门)——
  // 光秃文本显得像 bug,给个 disabled input 的形。表格背景列别用这个,用 readonly(文本)。
  if (node.widget === 'readonly-input') {
    return <Input id={id} disabled value={String(value ?? '')} />
  }
  // 只读:一律 readDisplay 文本(不出 disabled input——混合可编辑表格的「背景列」也走这)。
  if (node.readonly || node.widget === 'readonly') {
    return <div className="py-[7px] text-sm">{readDisplay(node, value)}</div>
  }
  if (node.widget === 'checkbox') return <Checkbox id={id} aria-label={label(node)} checked={value === true || value === 'true'} onChange={onChange} />
  if (node.widget === 'radio') return <RadioGroup id={id} label={label(node)} value={String(value ?? '')} onChange={onChange}
    options={(node.enum || []).map(value => ({ value: String(value), label: node.labels?.[String(value)] ?? String(value) }))} />
  if (node.widget === 'checkbox-group') return <CheckboxGroup id={id} label={label(node)} value={Array.isArray(value) ? value : []} onChange={onChange}
    options={(node.items?.enum || []).map(value => ({ value: String(value), label: node.labels?.[String(value)] ?? String(value) }))} />
  if (node.widget === 'tags') return <TagsInput id={id} label={label(node)} value={Array.isArray(value) ? value.filter((tag): tag is string => typeof tag === 'string') : []} onChange={onChange} maxLength={inputProps?.maxLength} />
  if (node.widget === 'percent') return <PercentInput id={id} label={label(node)} value={value} onChange={onChange} />
  if (node.widget === 'upload') return <FileField slug={node.uploadFn || ''} value={asAtts(value)} onChange={onChange}
    mode={node.fileFieldMode || 'edit'} allowModeSwitch={node.allowModeSwitch ?? true}
    accept={node.accept} maxSizeMb={node.maxSizeMb} maxCount={node.maxCount} />
  if (node.enumSource && 'fn' in node.enumSource) {
    // fn 源按 widget 细分:业务组件(person/dept)、层级(cascade/tree)、多选,否则单选 combobox/下拉。
    if (node.widget === 'person') return <PersonSelect id={id} node={node} value={value} onChange={onChange} onPatch={onPatch} ctx={ctx} />
    if (node.widget === 'dept') return <DeptSelect id={id} node={node} value={value} onChange={onChange} ctx={ctx} />
    if (node.widget === 'cascade') return <CascadeSelect id={id} node={node} value={value} onChange={onChange} ctx={ctx} />
    if (node.widget === 'tree') return <TreeSelect id={id} node={node} value={value} onChange={onChange} ctx={ctx} />
    if (node.widget === 'multiselect') return <MultiSelect id={id} node={node} value={value} onChange={onChange} ctx={ctx} />
    return <DynamicEnumSelect id={id} node={node} value={value} onChange={onChange} onPatch={onPatch} ctx={ctx} siblingNodes={siblingNodes} />
  }
  if (node.widget === 'multiselect') {
    return <MultiSelect id={id} node={node} value={value} onChange={onChange} ctx={ctx} />
  }
  if (node.enum) {
    return <EnumSelect id={id} node={node} value={value} onChange={onChange} />
  }
  if (node.type === 'boolean') {
    return <Switch id={id} checked={value === true || value === 'true'} onChange={(v) => onChange(v)} />
  }
  if (node.widget === 'date') return <DatePicker id={id} label={label(node)} value={String(value ?? '')} onChange={onChange} />
  if (node.widget === 'time') return <TimePicker id={id} label={label(node)} value={String(value ?? '')} onChange={onChange} />
  if (node.widget === 'month') return <MonthPicker id={id} label={label(node)} value={value === null ? null : String(value ?? '')} onChange={onChange} allowPresent={Boolean(ctx?.__allowPresent)} />
  if (node.widget === 'datetime') return <DateTimePicker id={id} label={label(node)} value={String(value ?? '')} onChange={onChange} />
  if (node.widget === 'textarea') {
    return <Textarea id={id} aria-label={label(node)} maxLength={inputProps?.maxLength} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} />
  }
  if (node.widget === 'daterange') {
    return <DateRangeInput id={id} value={String(value ?? '')} onChange={onChange} />
  }
  const numeric = node.type === 'number' || node.type === 'integer'
  return (
    <Input
      {...inputProps}
      id={id}
      aria-label={label(node)}
      type={numeric ? 'number' : inputProps?.type ?? 'text'}
      value={String(value ?? '')}
      onChange={(e) => onChange(numeric ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value)}
    />
  )
}

/** 附件上传单元格。两条来源统一渲染(见 upload.ts)：
 *  · 手动上传：用户点「上传」选文件 → uploadFn 传耐久桶。
 *  · agent 帮填：agent 只给【本机路径】{name,path} → 本组件自动"经 runner 隧道取字节 → 传 uploadFn 桶"固化成耐久 {name,url}。 */
function UploadCell({ slug, value, onChange }: { slug: string; value: Attachment[]; onChange: (v: Attachment[]) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const digestingRef = useRef(false)
  useEffect(() => {
    if (!slug) return
    const hasPending = (value || []).some((a) => localPathOf(a) && !a.error)
    if (!hasPending || digestingRef.current) return
    digestingRef.current = true; setBusy(true)
    ;(async () => {
      const next = await Promise.all((value || []).map(async (a) => {
        const p = localPathOf(a)
        if (!p || a.error) return a
        try {
          const res = await fetch(runnerFileHref(p))
          if (!res.ok) throw new Error(`取本地文件失败(${res.status})`)
          const blob = await res.blob()
          const file = new File([blob], a.name || p.split('/').pop() || 'attachment', { type: blob.type || 'application/octet-stream' })
          return await uploadFile(slug, file)
        } catch (e) { return { ...a, error: String((e as Error).message || e) } }
      }))
      onChange(next); setBusy(false); digestingRef.current = false
    })()
  }, [value, slug]) // eslint-disable-line react-hooks/exhaustive-deps
  async function pick(files: FileList | null) {
    if (!files || !files.length) return
    setBusy(true); setErr(null)
    try {
      const added: Attachment[] = []
      for (const file of Array.from(files)) added.push(await uploadFile(slug, file))
      onChange([...(value || []), ...added])
    } catch (e) { setErr(String((e as Error).message || e)) }
    finally { setBusy(false); if (ref.current) ref.current.value = '' }
  }
  return (
    <div className="flex flex-wrap items-center gap-1">
      {(value || []).map((a, i) => (
        <span key={i} className="inline-flex items-center gap-0.5 rounded-md bg-secondary px-1.5 py-0.5 text-xs">
          <a href={attHref(a)} target="_blank" rel="noreferrer" title={a.error ? `${attName(a)}（固化失败，暂活取自本机：${a.error}）` : attName(a)}
            className="inline-flex max-w-30 items-center gap-1 truncate text-foreground no-underline">
            {a.error
              ? <RiErrorWarningLine className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
              : <RiAttachment2Line className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            <span className="truncate">{attName(a)}</span>
          </a>
          <button onClick={() => onChange(value.filter((_, idx) => idx !== i))} title="移除"
            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center border-none bg-transparent text-muted-foreground">
            <RiCloseLine className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </span>
      ))}
      <input ref={ref} type="file" multiple hidden onChange={(e) => pick(e.target.files)} />
      <button onClick={() => ref.current?.click()} disabled={busy}
        className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-dashed border-border bg-transparent px-2 py-0.5 text-xs text-muted-foreground">
        {!busy && <RiAddLine className="h-3.5 w-3.5" aria-hidden="true" />}
        {busy ? '上传中…' : '上传'}
      </button>
      {err && <span className="text-[11px] text-destructive">{err}</span>}
    </div>
  )
}

const thCls = 'border-b border-border px-2.5 py-2 text-left font-medium text-muted-foreground'
const tdCls = 'border-b border-border px-2.5 py-1.5 align-middle'
// 宽表可用：首列 sticky 到左侧，横滚时始终可见。z-index 让它盖住其它列。
const stickyThCls = `${thCls} sticky left-0 z-20 bg-background`
const stickyTdCls = `${tdCls} sticky left-0 z-10 bg-background`

/** 单列最小宽度（避免 14 列均分挤到看不清）。可通过 node.columnWidth 覆盖。 */
const defaultColMinWidth = 120

export function AutoTable({ node, rows, editable, onChange, onRowClick, onRowAction, actionLabel, stickyFirstColumn = true, maxHeight, scrollRef, layout = 'auto', renderCell, renderHeader, stickyEndColumns = ['operation'] }: {
  layout?: 'auto' | 'fixed'
  /** Presentation only; undefined uses the schema renderer. Never changes row data. */
  renderHeader?: (node: Node, key: string) => ReactNode
  stickyEndColumns?: string[]
  renderCell?: (node: Node, value: unknown, row: Record<string, unknown>, key: string) => ReactNode
  node: Node; rows: Record<string, unknown>[]; editable?: boolean
  onChange?: (rows: Record<string, unknown>[]) => void
  onRowClick?: (row: Record<string, unknown>) => void
  /** rowActions(schema 声明)的接线:动作按钮点了干什么(通常 go 跳视图)。'delete' 在 editable 表内置删行,不经它。 */
  onRowAction?: (action: string, row: Record<string, unknown>, index: number) => void
  /** 按行定标签:同一个动作在不同状态下叫法不同(在跑的行叫「暂停」、已暂停的行叫「恢复」)。
   *  ⚠️ schema 里的 rowActions 是可序列化的静态声明,写不了这种按行判断——但**别因此把两个词
   *  拼成「暂停/恢复」糊弄过去**(2026-08 用户点名):动作名归 schema,怎么显示归渲染层,就是这个口。
   *  返回 undefined = 用默认标签。 */
  actionLabel?: (action: string, row: Record<string, unknown>, index: number) => string | undefined
  stickyFirstColumn?: boolean
  /** 限高(Tailwind 类,如 'max-h-[68vh]'):容器出纵向滚动 + 表头 sticky 固定首行(长列表看到底也知道列义)。 */
  maxHeight?: string
  /** 滚动容器 ref:列表翻页后把 scrollTop 归零(否则新页停在旧滚动位,看着像没翻页)。 */
  scrollRef?: { current: HTMLDivElement | null }
}) {
  const cols = node.items?.properties ?? {}
  const visibleNames=visible(Object.keys(cols),cols)
  const isEnd=(name:string)=>stickyEndColumns.includes(name)||label(cols[name])==='操作'
  const names=[...visibleNames.filter(name=>!isEnd(name)),...visibleNames.filter(isEnd)]
  const list = rows ?? []
  // ★ 同一 tick 的连续行更新必须【组合】而不是各自从 props 旧数组重算——
  //   DynamicEnumSelect 选中时连发 onChange(选中值)+onPatch(onSelectFill 联动),两次都基于旧 list 构造
  //   完整新数组交给父组件,后者覆盖前者 → 联动字段留下、选中值本身丢失(「行内搜索选择后不回显」实栽)。
  //   pendingRows 缓冲同 tick 的中间态,父状态落地(重渲染)后清空。
  const pendingRows = useRef<Record<string, unknown>[] | null>(null)
  useEffect(() => { pendingRows.current = null })
  const commitRows = (mut: (base: Record<string, unknown>[]) => Record<string, unknown>[]) => {
    const base = pendingRows.current ?? list
    pendingRows.current = mut(base)
    onChange?.(pendingRows.current)
  }
  const setCell = (i: number, name: string, v: unknown) =>
    commitRows((base) => base.map((r, j) => (j === i ? { ...r, [name]: v } : r)))
  const patchRow = (i: number, patch: Record<string, unknown>) =>
    commitRows((base) => base.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const blank = () => Object.fromEntries(names.map((n) => [n, cols[n].type === 'array' ? [] : /integer|number/.test(cols[n].type) ? '' : '']))
  const addRow = () => commitRows((base) => [...base, blank()])
  const delRow = (i: number) => commitRows((base) => base.filter((_, j) => j !== i))
  // 行操作列:schema 声明 rowActions 则以它为准('delete' 在 editable 表映射内置删行);
  // 未声明且 editable 保留内置「删除」。渲染为行内文本按钮(动作通常 ≤3,不值得收菜单)。
  const ACTION_LABELS: Record<string, string> = { edit: '编辑', delete: '删除', detail: '详情', view: '查看' }
  const actions = node.rowActions ?? []
  const showOps = actions.length > 0 || Boolean(editable)
  const actionColumnWidth = Math.max(80, actions.reduce((width, action) => width + Math.max(56, action.length * 14 + 16), 0))
  const colSpan = names.length + (showOps ? 1 : 0)
  const WIDE_WIDGETS = new Set(['person', 'dept', 'multiselect', 'cascade', 'tree'])
  const isSelecty = (c: Node) => Boolean(c.enumSource || c.enum || WIDE_WIDGETS.has(c.widget || ''))
  const colMinWidth = (n: string) => (cols[n] as Node & { columnWidth?: number }).columnWidth ?? (isSelecty(cols[n]) ? 168 : defaultColMinWidth)
  const tableElement=useRef<HTMLTableElement>(null)
  const [measured,setMeasured]=useState<Record<string,number>>({})
  useEffect(()=>{
    const table=tableElement.current;if(!table)return
    const update=()=>{const next=Object.fromEntries(Array.from(table.querySelectorAll<HTMLTableCellElement>('thead th[data-column]')).map(cell=>[cell.dataset.column!,cell.getBoundingClientRect().width]));setMeasured(old=>JSON.stringify(old)===JSON.stringify(next)?old:next)}
    update();if(typeof ResizeObserver==='undefined')return;const observer=new ResizeObserver(update);observer.observe(table);return()=>observer.disconnect()
  },[names.join('|'),list.length])
  const endOffset=(name:string)=>names.slice(names.indexOf(name)+1).filter(isEnd).reduce((sum,key)=>sum+(measured[key]||colMinWidth(key)),showOps?(measured.__rowActions||actionColumnWidth):0)
  const useSticky = stickyFirstColumn && names.length >= 5
  // 表头固定首行:限高容器内 thead 单元格 sticky top-0(需逐格 sticky,thead/tr sticky 在部分浏览器不生效);
  // 首列格 left+top 双向 sticky,z 抬高盖住两个方向滚进来的内容。
  const stickyHead = Boolean(maxHeight)
  const thBase = (idx: number) =>
    useSticky && idx === 0
      ? (stickyHead ? `${thCls} sticky left-0 top-0 z-40 bg-background` : stickyThCls)
      : (stickyHead ? `${thCls} sticky top-0 z-30 bg-background` : thCls)
  return (
    <div ref={scrollRef} role="region" aria-label="数据表格" tabIndex={0} className={maxHeight ? `overflow-x-auto overflow-y-auto ${maxHeight}` : 'overflow-x-auto'}>
      <table ref={tableElement} className="w-full border-collapse" style={{ tableLayout: layout, minWidth: layout === 'fixed' ? names.reduce((sum, n) => sum + colMinWidth(n), showOps ? actionColumnWidth : 0) : undefined }}>
        {layout === 'fixed' && <colgroup>{names.map(n => <col key={n} style={{ width: colMinWidth(n) }} />)}{showOps && <col style={{ width: actionColumnWidth }} />}</colgroup>}
        <thead><tr>
          {names.map((n, idx) => (
            <th key={n} data-column={n}
                className={`${thBase(idx)}${isEnd(n)?' omni-table-end-cell':''}`}
                style={{ minWidth: colMinWidth(n),...(isEnd(n)?{right:endOffset(n)}:{}) }}>
              {renderHeader?.(cols[n],n) ?? label(cols[n])}{cols[n].required && <span className="text-destructive"> *</span>}
            </th>
          ))}
          {showOps && <th data-column="__rowActions" className={`${stickyHead ? `${thCls} sticky top-0 z-30 bg-background` : thCls} omni-table-end-cell text-center`} style={{ minWidth: actionColumnWidth,right:0 }}>操作</th>}
        </tr></thead>
        <tbody>
          {list.map((r, i) => (
            <tr key={(r?.id as number | string) ?? i}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={onRowClick ? 'cursor-pointer hover:bg-muted/40' : undefined}>
              {names.map((n, idx) => (
                <td key={n} data-field={n}
                    className={`${useSticky && idx === 0 ? stickyTdCls : tdCls}${isEnd(n)?' omni-table-end-cell':''}`}
                    style={{ minWidth: colMinWidth(n),...(isEnd(n)?{right:endOffset(n)}:{}) }}>
                  {editable
                    ? <AutoInput node={cols[n]} value={r?.[n]} onChange={(v) => setCell(i, n, v)}
                                 onPatch={(patch) => patchRow(i, patch)} ctx={r} siblingNodes={cols} />
                    : (renderCell?.(cols[n], r?.[n], r, n) ?? readDisplay(cols[n], r?.[n]))}
                </td>
              ))}
              {showOps && (
                <td data-field="__rowActions" className={`${tdCls} omni-table-end-cell text-center`} style={{right:0}}>
                  {actions.length > 0
                    ? actions.map((act) => (
                        <button key={act}
                          onClick={(e) => { e.stopPropagation(); act === 'delete' && editable ? delRow(i) : onRowAction?.(act, r, i) }}
                          className={`cursor-pointer whitespace-nowrap border-none bg-transparent px-1 text-xs ${act === 'delete' ? 'text-destructive' : 'text-primary hover:underline'}`}>
                          {actionLabel?.(act, r, i) ?? ACTION_LABELS[act] ?? act}
                        </button>
                      ))
                    : (
                      <button onClick={(e) => { e.stopPropagation(); delRow(i) }} title="删除本行"
                        className="cursor-pointer whitespace-nowrap border-none bg-transparent text-destructive">删除</button>
                    )}
                </td>
              )}
            </tr>
          ))}
          {list.length === 0 && (
            <tr><td className={`${tdCls} py-5 text-center text-muted-foreground`} colSpan={colSpan || 1}>
              {editable ? '还没有明细。点下方「新增明细」逐行填，或点「让助手填」代填。' : '暂无数据'}
            </td></tr>
          )}
        </tbody>
      </table>
      {editable && node.mergeBy !== 'id' && (   // mergeBy:'id' = 固定行集(行由取数播种),不许手工增行
        <div className="mt-2">
          <button onClick={addRow}
            className="inline-flex cursor-pointer items-center gap-1 rounded-lg border border-border bg-secondary px-3 py-1.5">
            <RiAddLine className="h-4 w-4" aria-hidden="true" />新增明细
          </button>
        </div>
      )}
    </div>
  )
}

export function AutoObject({ props, value, editable, onChange, layout, onRowAction }: {
  props: Record<string, Node>
  value: Record<string, unknown>
  editable?: boolean
  onChange?: (key: string, v: unknown) => void
  layout?: { columns?: number }
  /** 嵌套行集声明了 rowActions 时的接线,原样透传给 AutoTable。 */
  onRowAction?: (action: string, row: Record<string, unknown>, index: number) => void
}) {
  const objectId = useId()
  const v = value ?? {}
  const patch = (patchObj: Record<string, unknown>) => {
    if (!onChange) return
    for (const [k, val] of Object.entries(patchObj)) onChange(k, val)
  }
  const cols = layout?.columns && layout.columns > 1 ? layout.columns : 1
  const gridClass = cols === 2 ? 'grid grid-cols-1 gap-x-4 md:grid-cols-2'
                  : cols === 3 ? 'grid grid-cols-1 gap-x-4 md:grid-cols-2 lg:grid-cols-3'
                  : cols === 4 ? 'grid grid-cols-1 gap-x-4 md:grid-cols-2 lg:grid-cols-4'
                  : ''
  const entries = Object.entries(props).filter(([, n]) => n.widget !== 'hidden')
  const chunks: Array<{ kind: 'scalar' | 'full'; items: Array<[string, Node]> }> = []
  // 结构分派按【widget 优先】:multiselect/cascade/tree/upload 的值虽是 array/object,
  // 但它们是标量语义的控件(AutoInput 分派),不是"行集/字段组"——按 type 甩给 AutoTable/fieldset
  // 会渲染成一张莫名其妙的表(2026-07 oms 压测实栽:级联/多选触发器整个没渲染出来)。
  const WIDGET_SCALAR = new Set(['multiselect', 'cascade', 'tree', 'upload', 'person', 'dept', 'tags', 'checkbox-group'])
  for (const e of entries) {
    const [, node] = e
    const isFull = (node.type === 'array' || node.type === 'object') && !WIDGET_SCALAR.has(node.widget || '')
    if (isFull) chunks.push({ kind: 'full', items: [e] })
    else {
      const last = chunks[chunks.length - 1]
      if (last?.kind === 'scalar') last.items.push(e)
      else chunks.push({ kind: 'scalar', items: [e] })
    }
  }
  const renderScalar = ([name, node]: [string, Node]) => {
    const fieldId = `omni-field-${objectId}-${name}`
    return (
    <Field key={name} id={fieldId} hint={hint(node)}
      label={<>{label(node)}{node.required && <span className="text-destructive"> *</span>}</>}>
      {editable
        // data-field=字段名:回归用例的稳定定位符(新组件触发器是 button,没有它没法精确点)
        ? <div data-field={name}><AutoInput id={fieldId} node={node} value={v[name]} onChange={(val) => onChange?.(name, val)}
                     onPatch={patch} ctx={v} siblingNodes={props} /></div>
        : <div id={fieldId} data-field={name}>{readDisplay(node, v[name])}</div>}
    </Field>
    )
  }
  const renderFull = ([name, node]: [string, Node]) => {
    if (node.type === 'array') {
      return (
        <div key={name} className="mb-3" data-field={name}>
          <div className="mb-1 text-xs font-medium text-foreground">{label(node)}</div>
          {hint(node) != null && (
            <div className="mb-1 text-[11px] leading-snug text-muted-foreground">{hint(node)}</div>
          )}
          <AutoTable node={node} rows={(v[name] as Record<string, unknown>[]) ?? []} editable={editable}
                     onChange={editable ? (rows) => onChange?.(name, rows) : undefined} onRowAction={onRowAction} />
        </div>
      )
    }
    return (
      <fieldset key={name} data-field={name} className="mb-3 rounded-lg border border-border p-3">
        <legend className="px-1 text-xs font-medium text-foreground">{label(node)}</legend>
        {hint(node) != null && (
          <div className="mb-2 text-[11px] leading-snug text-muted-foreground">{hint(node)}</div>
        )}
        <AutoObject props={node.properties ?? {}} value={(v[name] as Record<string, unknown>) ?? {}} editable={editable}
                    onChange={(k, val) => onChange?.(name, { ...(v[name] as Record<string, unknown>), [k]: val })} />
      </fieldset>
    )
  }
  return (
    <>
      {chunks.map((chunk, i) => chunk.kind === 'full'
        ? <Fragment key={i}>{chunk.items.map(renderFull)}</Fragment>
        : (gridClass
            ? <div key={i} className={`${gridClass} mb-1`}>{chunk.items.map(renderScalar)}</div>
            : <Fragment key={i}>{chunk.items.map(renderScalar)}</Fragment>)
      )}
    </>
  )
}
