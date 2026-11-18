import { useId, useRef, type ReactNode } from 'react'
import { cn } from './ui'
import { RiArrowDownSLine, RiCheckLine } from './remix-icons'

type TabItem = { value: string; label: ReactNode; content: ReactNode; disabled?: boolean; ariaLabel?:string; description?:string }

/** Controlled tabs keep inactive panels mounted, preserving their local drafts. */
export function Tabs({ label, items, value, onChange }: { label: string; items: TabItem[]; value: string; onChange: (value: string) => void }) {
  const id = useId()
  const buttons = useRef(new Map<string, HTMLButtonElement>())
  const enabled = items.filter(item => !item.disabled)
  const active = enabled.find(item => item.value === value)?.value ?? enabled[0]?.value
  return <div className="min-w-0">
    <div role="tablist" aria-label={label} className="flex overflow-x-auto border-b border-border">
      {items.map((item, index) => <button key={item.value} ref={element => { if (element) buttons.current.set(item.value, element); else buttons.current.delete(item.value) }}
        type="button" role="tab" aria-label={item.ariaLabel} aria-description={item.description} id={`${id}-tab-${index}`} aria-controls={`${id}-panel-${index}`}
        aria-selected={active === item.value} disabled={item.disabled} tabIndex={active === item.value ? 0 : -1}
        className={cn('shrink-0 border-0 border-b-2 bg-transparent px-4 py-2 text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50',
          active === item.value ? 'border-primary font-medium text-primary' : 'border-transparent text-muted-foreground enabled:hover:bg-muted enabled:hover:text-foreground')}
        onClick={() => onChange(item.value)} onKeyDown={event => {
          const current = enabled.findIndex(option => option.value === item.value)
          const next = event.key === 'Home' ? 0 : event.key === 'End' ? enabled.length - 1
            : event.key === 'ArrowRight' ? (current + 1) % enabled.length
            : event.key === 'ArrowLeft' ? (current - 1 + enabled.length) % enabled.length : -1
          if (next < 0) return
          event.preventDefault()
          const target = enabled[next].value
          onChange(target); buttons.current.get(target)?.focus()
        }}>{item.label}</button>)}
    </div>
    {items.map((item, index) => <div key={item.value} id={`${id}-panel-${index}`} role="tabpanel" aria-labelledby={`${id}-tab-${index}`}
      hidden={active !== item.value} tabIndex={0} className="py-4 focus-visible:outline-2 focus-visible:outline-ring">{item.content}</div>)}
  </div>
}

/** Each section opens independently; native details supplies keyboard and expanded-state semantics. */
export function Accordion({ items, defaultOpen = [] }: {
  items: Array<{ value: string; title: ReactNode; content: ReactNode }>; defaultOpen?: string[]
}) {
  // Initial openness is deliberately uncontrolled so user toggles survive parent renders.
  const initial = useRef(new Set(defaultOpen))
  return <div className="divide-y divide-border rounded-lg border border-border bg-card">
    {items.map(item => <details key={item.value} open={initial.current.has(item.value)} className="group px-4">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden">
        <span className="min-w-0 break-words">{item.title}</span>
        <RiArrowDownSLine aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="break-words pb-4 text-sm leading-relaxed text-muted-foreground">{item.content}</div>
    </details>)}
  </div>
}

/** Display-only linear progress. Business transitions belong to the caller/backend. */
export function Steps({ label, items, current }: { label: string; items: Array<{ value: string; label: ReactNode; description?: ReactNode }>; current: string }) {
  const active = items.findIndex(item => item.value === current)
  return <div className="@container"><ol aria-label={label} className="m-0 flex list-none flex-col gap-4 p-0 @min-[32rem]:flex-row">
    {items.map((item, index) => <li key={item.value} aria-current={index === active ? 'step' : undefined} className="relative flex min-w-0 flex-1 items-start gap-3">
      <span aria-hidden="true" className={cn('flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium',
        index === active ? 'border-primary bg-primary text-primary-foreground' : index < active ? 'border-primary/30 bg-accent text-primary' : 'border-border bg-card text-muted-foreground')}>
        {index < active ? <RiCheckLine className="h-4 w-4" /> : index + 1}</span>
      <div className="min-w-0 pt-0.5 text-sm"><span className="sr-only">{index < active ? '已完成：' : index === active ? '当前：' : '未开始：'}</span>
        <span className={cn('break-words', index === active && 'font-medium')}>{item.label}</span>
        {item.description && <p className="m-0 mt-1 break-words text-xs text-muted-foreground">{item.description}</p>}
      </div>
      {index < items.length - 1 && <span aria-hidden="true" className={cn('absolute -bottom-3 left-[13px] top-8 w-px @min-[32rem]:static @min-[32rem]:mt-3.5 @min-[32rem]:h-px @min-[32rem]:w-auto @min-[32rem]:flex-1', index < active ? 'bg-primary/30' : 'bg-border')} />}
    </li>)}
  </ol></div>
}
