/**
 * FaaS UI kit（baseline 组件库，copy-in）。
 *
 * 皮肤契约 = Tailwind v4 工具类 + cva 变体（shadcn 同款结构）：
 *  - token 层在 theme.css（.app-root 变量，品牌真源）；类名经 @theme inline 映射消费 token
 *    （bg-primary / text-muted-foreground / border-border …），不写死色值。
 *  - 组件只组类名，不写行内观感样式。唯一允许的行内 style 是【数据驱动】的值（如 Badge 按状态取色）。
 *  - 这套是**你的**（拷进 app）——可以加变体、改类名、删用不到的；换肤改 theme.css 的 token 一处生效。
 *  - 视图里的自定义排版直接写 Tailwind 类名（flex gap-3 …）；合并/覆盖组件类名用下面的 cn()。
 *
 * 表格不在本文件：列表/行集一律用 auto.tsx 的 AutoTable（按 schema 声明渲染，不手写 columns）。
 */
import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { cva, cx, type VariantProps } from 'class-variance-authority'
import { twMerge } from 'tailwind-merge'
import { RiCheckboxCircleLine, RiCloseCircleLine, RiErrorWarningLine, RiInformationLine } from './remix-icons'
import { PortalRootProvider } from './portal'

/** 类名合并：后写的覆盖先写的（处理 Tailwind 同组类冲突）。应用自定义组件也用它。 */
export const cn = (...inputs: Parameters<typeof cx>) => twMerge(cx(...inputs))

/**
 * PageShell —— 路由视图的统一页面骨架。
 *
 * 何时用：列表、表单、详情等完整页面需要一致留白、标题操作区和加载/错误兜底时。
 * 如何用：title/actions 描述页面级身份和动作，children 组合 FilterBar、FormSection、DataGrid 等业务区域；
 * loading/error 只控制整页状态。它不负责查询、表单状态或业务布局。
 */
export function PageShell({
  title, actions, wide, loading, error, children, ...rest
}: {
  title?: ReactNode; actions?: ReactNode
  /** 保留页面级宽布局语义；表单与详情的可读行长由其内部内容容器控制。 */
  wide?: boolean
  loading?: boolean; error?: unknown; children?: ReactNode
  'data-testid'?: string
}) {
  return (
    <div {...rest} className="w-full px-[30px] py-4 md:py-5">
      {(title || actions) && (
        <header className="mb-5 flex flex-wrap items-start gap-3">
          <div className="min-w-0 flex-1">
            {title && <h1 className="m-0 text-xl font-semibold text-foreground">{title}</h1>}
          </div>
          <div data-omni-view-actions className="flex flex-wrap items-center gap-2">{actions}</div>
        </header>
      )}
      {loading ? <Loading /> : error ? <ErrorState error={error} /> : children}
    </div>
  )
}

// ─── Card（页面内结构只用边框分层，不使用悬浮阴影）──────────────────────────
export function Card({
  children, className, interactive, selected, ...rest
}: { children?: ReactNode; interactive?: boolean; selected?: boolean } & React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      {...rest}
      className={cn(
        'rounded-lg border border-border bg-card p-4',
        interactive && 'cursor-pointer transition-colors duration-150 hover:border-input',
        selected && 'border-primary',
        className,
      )}
    >
      {children}
    </div>
  )
}

// ─── Button ────────────────────────────────────────────────────────────────
// variant=外观风格；tone=领域语义色（成功/危险），显式传入时优先于 variant。disabled 自动变灰。
const buttonVariants = cva(
  'inline-flex min-h-8 shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded border px-3 py-1.5 text-sm font-normal leading-tight outline-none transition-[background-color,border-color,color] duration-150 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50',
  {
    variants: {
      variant: {
        primary: 'border-primary bg-primary text-primary-foreground hover:bg-primary-hover active:bg-primary-active',
        secondary: 'border-border bg-card text-secondary-foreground hover:border-input hover:bg-muted',
        ghost: 'border-transparent bg-transparent text-foreground hover:bg-muted',
      },
      tone: {
        success: 'border-success bg-success text-white hover:bg-success/92',
        destructive: 'border-destructive bg-destructive text-white hover:bg-destructive/92',
      },
    },
    defaultVariants: { variant: 'primary' },
  },
)
export function Button({
  variant, tone, className, ...rest
}: VariantProps<typeof buttonVariants> & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  // 传了 tone 就把 variant 置 null（绕过 default），避免两组背景类同时在场
  return <button {...rest} className={cn(buttonVariants({ variant: tone ? null : variant, tone }), className)} />
}

// ─── Badge（状态 pill）─────────────────────────────────────────────────────
// 常见状态名→领域语义 token；业务自有状态用 color 直接指定色值（优先级最高）。
// 颜色是【数据驱动】的（按运行时状态值取色），所以走行内 style——这是约定内的例外。
const BADGE_TONE: Record<string, string> = {
  created: 'var(--info)', paid: 'var(--primary)', shipped: 'var(--warning)', cancelled: 'var(--destructive)',
  pending: 'var(--warning)', processing: 'var(--warning)',
  active: 'var(--success)', approved: 'var(--success)', done: 'var(--success)',
  success: 'var(--success)', won: 'var(--success)', online: 'var(--success)',
  rejected: 'var(--destructive)', failed: 'var(--destructive)', error: 'var(--destructive)',
  false: 'var(--muted-foreground)', true: 'var(--info)', offline: 'var(--muted-foreground)',
}
export function Badge({ tone, color, children }: { tone?: string; color?: string; children?: ReactNode }) {
  const c = color || (tone && BADGE_TONE[tone.toLowerCase()]) || 'var(--muted-foreground)'
  return (
    <span
      className="inline-flex items-center rounded-full bg-[color-mix(in_srgb,currentColor_9%,transparent)] px-2 py-0.5 text-xs font-medium leading-normal ring-1 ring-inset ring-[color-mix(in_srgb,currentColor_28%,transparent)]"
      style={{ color: c }}
    >
      {children ?? tone}
    </span>
  )
}

/** 列格式化助手：金额/日期/百分比。numeric 字段 API 常返回字符串，先 Number()。
 *  money(v, 2) 带 2 位小数；默认不带小数。 */
export const fmt = {
  money: (v: unknown, decimals = 0) =>
    `¥${Number(v ?? 0).toLocaleString(undefined, { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`,
  date: (v: unknown) => (v ? new Date(String(v)).toLocaleDateString() : ''),
  datetime: (v: unknown) => (v ? new Date(String(v)).toLocaleString() : ''),
  pct: (v: unknown) => `${(Number(v ?? 0) * 100).toFixed(1)}%`,
}

// ─── DescList：详情/只读 key-value 排版（详情页、确认面板高频）──────────────
export function DescList({ items }: { items: Array<{ label: ReactNode; value: ReactNode }> }) {
  return (
    <dl className="m-0 grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2">
      {items.map((it, i) => (
        <Fragment key={i}>
          <dt className="text-muted-foreground">{it.label}</dt>
          <dd className="m-0">{it.value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

// ─── Field / Input / Select / Textarea（表单基件）──────────────────────────
/** 字段容器。label 只通过 htmlFor 关联具体触发器，不包裹控件与浮层，避免选择操作被转发。 */
export function Field({ id, label, hint, error, required, children }: {
  id?: string; label: ReactNode; hint?: ReactNode; error?: ReactNode; required?: boolean; children: ReactNode
}) {
  return (
    <div className="mb-3 block">
      <label id={id ? `${id}-label` : undefined} htmlFor={id}
        className="mb-1.5 block text-xs font-medium text-secondary-foreground">
        {label}{required && <span className="ml-0.5 text-destructive" aria-hidden="true">*</span>}
      </label>
      {children}
      {hint && !error && <div id={id ? `${id}-hint` : undefined} className="mt-1 text-xs text-muted-foreground">{hint}</div>}
      {error && <div id={id ? `${id}-error` : undefined} className="mt-1 text-xs font-medium text-destructive">{error}</div>}
    </div>
  )
}
/** 输入族外壳【单源】:Input/Select/Textarea/选择族触发器(SelectShell)/shadcn SelectTrigger 全消费它。
 *  ⚠️ 规矩:新输入类组件别自带 shadow/圆角/边框/字号——散写必不统一(实栽:shadcn 触发器自带 shadow-sm,
 *  和 Input 并排一个有影一个没影,用户点名)。要改观感,改这一行,全族一起变。 */
export const controlCls = 'h-8 w-full rounded border border-input bg-card px-2.5 py-1 text-sm text-foreground outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/20 disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground'
const inputCls = controlCls
export function Input(props: React.ComponentPropsWithRef<'input'>) {
  return <input {...props} autoComplete={props.autoComplete ?? 'off'} className={cn(inputCls, props.className)} />
}
// ⚠️ 这里【没有】Select——下拉用组件库那个 shadcn Select(_shared/ui/select,随模板自带):
//   import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../_shared/ui/select'
// 曾经这里也导出过一个同名的裸 <select> 薄封装,引擎侧(auto.tsx)早就迁去 shadcn 了,
// 它就成了纯遗留孤儿——路径只差一个「/」,手写 view 的人从 '../_shared/ui' 一把梭引组件时
// 顺手拿到的就是它,外观不受主题控制而 check 不响(2026-07 用户点名)。删掉它,新 app 引它
// 直接构建报错,比任何门禁都硬。同款教训见 DataTable/AutoTable 双轨。
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(inputCls, 'h-auto min-h-16 resize-y', props.className)} />
}
/** 定位必填未填:滚动到该字段并闪红一圈(表单 submit 校验失败时用)。
 *  类名字面量写在这,Tailwind 扫描才会把 ring-2/ring-destructive 编进产物。 */
export function flashField(name: string) {
  const el = document.querySelector(`[data-field="${name}"]`) as HTMLElement | null
  if (!el) return
  el.scrollIntoView({ behavior: 'smooth', block: 'center' })
  el.classList.add('ring-2', 'ring-destructive', 'rounded-lg')
  setTimeout(() => el.classList.remove('ring-2', 'ring-destructive', 'rounded-lg'), 2000)
}

/** 布尔开关(f.boolean 的编辑态)。手搭 role=switch(开关的行为面就是一个按钮:点击/空格切换,
 *  无焦点陷阱等复杂行为,不值得为它引 @radix-ui/react-switch;想换 Radix 版只改这一处)。 */
export function Switch({ checked, onChange, disabled, ...rest }: {
  checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; id?: string; 'aria-labelledby'?: string; 'data-testid'?: string
}) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} {...rest}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border border-transparent outline-none transition-colors duration-150',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-primary' : 'bg-secondary border-border',
      )}>
      <span className={cn(
        'pointer-events-none block h-4 w-4 rounded-full bg-card transition-transform duration-150',
        checked ? 'translate-x-[18px]' : 'translate-x-0.5',
      )} />
    </button>
  )
}

// ─── 空 / 载 / 错（都支持透传 data-testid，保留 app 的可测契约）──────────────
export function EmptyState({ children, ...rest }: { children?: ReactNode; 'data-testid'?: string }) {
  return <div {...rest} className="rounded-lg border border-dashed border-border bg-card px-4 py-10 text-center text-muted-foreground">{children ?? '暂无数据'}</div>
}
export function Loading({ label = '加载中…', ...rest }: { label?: string; 'data-testid'?: string }) {
  return <div {...rest} role="status" aria-live="polite" className="py-8 text-center text-muted-foreground">{label}</div>
}
/** Failed reads are not empty results. Wire onRetry={feed.retry}; form values remain owned by accept. */
export function ErrorState({ error, onRetry, ...rest }: { error?: unknown; onRetry?: () => void; 'data-testid'?: string }) {
  const msg = error instanceof Error ? error.message : String(error ?? '出错了')
  return (
    <div {...rest} role="alert" className="flex items-start gap-2 rounded-lg border border-destructive/25 bg-destructive/8 p-3 text-destructive">
      <RiCloseCircleLine className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{msg}</span>
      {onRetry && <button type="button" onClick={onRetry} className="shrink-0 cursor-pointer underline">重试</button>}
    </div>
  )
}

export function Feedback({ tone = 'info', children, ...rest }: {
  tone?: 'info' | 'success' | 'warning' | 'danger'; children: ReactNode; 'data-testid'?: string
}) {
  const Icon = tone === 'success' ? RiCheckboxCircleLine : tone === 'warning' ? RiErrorWarningLine : tone === 'danger' ? RiCloseCircleLine : RiInformationLine
  const cls = tone === 'success'
    ? 'border-success/25 bg-success/8 text-success'
    : tone === 'warning'
      ? 'border-warning/25 bg-warning/8 text-warning'
      : tone === 'danger'
        ? 'border-destructive/25 bg-destructive/8 text-destructive'
        : 'border-info/25 bg-info/8 text-info'
  return (
    <div {...rest} role={tone === 'danger' ? 'alert' : 'status'} aria-live="polite"
      className={cn('flex items-start gap-2 rounded-lg border px-3 py-2 text-sm', cls)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  )
}

export function ConfirmDialog({ open, title, description, confirmLabel = '确认', busy, danger, onConfirm, onClose }: {
  open: boolean; title: ReactNode; description?: ReactNode; confirmLabel?: string; busy?: boolean; danger?: boolean
  onConfirm: () => void; onClose: () => void
}) {
  const [portalRoot, setPortalRoot] = useState<HTMLDialogElement | null>(null)
  useEffect(() => {
    const dialog = portalRoot
    if (!dialog) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open, portalRoot])
  useEffect(() => {
    const dialog = portalRoot
    if (!dialog) return
    const onCancel = (e: Event) => { e.preventDefault(); if (!busy) onClose() }
    const onClosed = () => { if (open) onClose() }
    dialog.addEventListener('cancel', onCancel)
    dialog.addEventListener('close', onClosed)
    return () => { dialog.removeEventListener('cancel', onCancel); dialog.removeEventListener('close', onClosed) }
  }, [busy, onClose, open, portalRoot])
  return (
    <dialog ref={setPortalRoot} className="m-auto w-[min(440px,calc(100vw-32px))] rounded-lg border border-border bg-card p-0 text-card-foreground shadow-[var(--shadow-float)] backdrop:bg-slate-950/30">
      <PortalRootProvider el={portalRoot}>
        <div className="p-5">
          <h2 className="m-0 text-base font-semibold">{title}</h2>
          {description && <div className="mt-2 text-sm leading-6 text-muted-foreground">{description}</div>}
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>返回</Button>
            <Button type="button" tone={danger ? 'destructive' : undefined} disabled={busy} onClick={onConfirm}>
              {busy ? '处理中…' : confirmLabel}
            </Button>
          </div>
        </div>
      </PortalRootProvider>
    </dialog>
  )
}

// ─── useFetch：只读请求；显式 retry，不自动重放写操作。失败/重试时清除旧结果，防止 provide 把过期数据当本轮成功。──
export function useFetch<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => setRevision(n => n + 1), [])
  useEffect(() => {
    let alive = true
    setLoading(true); setError(null); setData(null)
    Promise.resolve().then(fn).then((d) => { if (alive) setData(d) })
      .catch((e) => { if (alive) setError(e) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, revision])
  return { data, loading, error, retry }
}
