/**
 * daterange.tsx —— 日期区间选择(平台基础组件,widget:'daterange' / f.dateRange 的渲染件)。
 * 形态 = shadcn Range Picker(按钮触发 + react-day-picker 双月日历弹层),左侧叠一列预设档。
 * 值协议(schema.ts DATE_RANGE_PRESETS 是唯一真源):预设键(last_90d…) 或 YYYY-MM-DD..YYYY-MM-DD(含首尾)。
 * 展示:预设显示中文档名+解析出的实际起止;自定义显示起止日期。
 */
import { useEffect, useRef, useState } from 'react'
import { DayPicker, type DateRange as DayRange } from 'react-day-picker'
import { zhCN } from 'react-day-picker/locale'
import './daterange.css'
import { RiArrowLeftSLine, RiArrowRightSLine, RiCalendarLine } from '../remix-icons'
import { DATE_RANGE_PRESETS } from '../schema'
import { displayRange } from '../viz'
import { cn, controlCls } from '../ui'
import { FloatingLayer } from '../portal'

const iso = (x?: Date) =>
  x ? `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}` : ''

function CalendarChevron({ className, orientation }: { className?: string; orientation?: 'up' | 'down' | 'left' | 'right' }) {
  const Icon = orientation === 'left' ? RiArrowLeftSLine : RiArrowRightSLine
  return <Icon className={className} size={18} aria-hidden="true" />
}

export function DateRangePicker({ id, value, onChange }: { id?: string; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = useState(false)
  const [compact, setCompact] = useState(false)
  // 两段式点选草稿:开弹层即清空(总是开始一段新选择),第一击定起点、第二击定终点并提交收起。
  // 不用 DayPicker 的 onSelect——已有选区时它把新点击算成「改区间」直接给 from+to,行为不可预期。
  const [draft, setDraft] = useState<DayRange | undefined>(undefined)
  const wrap = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const h = (e: MouseEvent) => {
      const target = e.target as Node
      const inFloatingLayer = target instanceof Element && !!target.closest('[data-omni-floating-layer]')
      if (!wrap.current?.contains(target) && !inFloatingLayer) setOpen(false)
    }
    document.addEventListener('mousedown', h)
    return () => document.removeEventListener('mousedown', h)
  }, [])
  useEffect(() => {
    const update = () => {
      const trigger = wrap.current?.getBoundingClientRect()
      const app = wrap.current?.closest('.app-root')?.getBoundingClientRect()
      if (trigger && app) setCompact(app.right - trigger.left < 590)
    }
    update()
    const observer = new ResizeObserver(update)
    if (wrap.current) observer.observe(wrap.current)
    const appRoot = wrap.current?.closest('.app-root')
    if (appRoot) observer.observe(appRoot)
    return () => observer.disconnect()
  }, [])

  const preset = DATE_RANGE_PRESETS.find(([k]) => k === value)
  const hasValue = Boolean(value.trim())
  const d = displayRange(value)
  const label = !hasValue ? '请选择日期范围' : preset ? `${preset[1]} · ${d.from} ~ ${d.to}` : `${d.from} ~ ${d.to}`
  const sel: DayRange | undefined = hasValue ? { from: new Date(d.from + 'T00:00:00'), to: new Date(d.to + 'T00:00:00') } : undefined

  return (
    <div ref={wrap} className="relative">
      <button ref={triggerRef} id={id} type="button" data-testid="daterange-trigger"
        aria-haspopup="dialog" aria-expanded={open}
        className={cn(controlCls, 'flex cursor-pointer items-center gap-2 text-left', !hasValue && 'text-muted-foreground')}
        onClick={() => { setDraft(undefined); setOpen((o) => !o) }}>
        <RiCalendarLine size={16} className="shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="truncate">{label}</span>
      </button>
      {open && (
        <FloatingLayer anchor={triggerRef.current} layerRef={panelRef} matchAnchorWidth={false}
          className="daterange-panel flex overflow-hidden rounded-lg border border-border bg-popover text-popover-foreground shadow-[var(--shadow-float)]">
          <div className="daterange-presets">
            <button type="button" className="daterange-preset" onClick={() => { onChange(''); setOpen(false) }}>不限日期</button>
            {DATE_RANGE_PRESETS.map(([k, l]) => (
              <button key={k} type="button"
                className={cn('daterange-preset', value === k && 'daterange-preset-selected')}
                onClick={() => { onChange(k); setOpen(false) }}>
                {l}
              </button>
            ))}
          </div>
          <DayPicker mode="range" numberOfMonths={compact ? 1 : 2} locale={zhCN} defaultMonth={sel?.from}
            selected={draft ?? sel}
            onDayClick={(day) => {
              if (!draft?.from || draft.to) { setDraft({ from: day }); return }   // 第一击(或重开一段):定起点
              const a = draft.from <= day ? draft.from : day
              const z = draft.from <= day ? day : draft.from                     // 支持反向点选
              setDraft({ from: a, to: z })
              onChange(`${iso(a)}..${iso(z)}`)
              setOpen(false)
            }}
            components={{ Chevron: CalendarChevron }}
            className="daterange-calendar" />
        </FloatingLayer>
      )}
    </div>
  )
}
