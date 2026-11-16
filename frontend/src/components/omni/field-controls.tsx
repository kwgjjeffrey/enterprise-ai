import { useId, useRef, useState, type InputHTMLAttributes } from 'react'
import { Button, cn, controlCls, Input } from './ui'
import { RiCloseLine } from './remix-icons'

type Choice = { value: string; label: string; disabled?: boolean }
const choiceCls = 'h-4 w-4 shrink-0 cursor-pointer accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50'

/** Native inputs retain browser keyboard behavior; labels come from Field or the choice group. */
export function Checkbox({ checked, onChange, className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'checked' | 'onChange'> & {
  checked: boolean; onChange: (checked: boolean) => void
}) {
  return <input {...props} type="checkbox" checked={checked} onChange={event => onChange(event.target.checked)} className={cn(choiceCls, className)} />
}

type ChoiceProps = { id?: string; label: string; options: Choice[]; disabled?: boolean }
export function RadioGroup({ id, label, options, value, onChange, disabled }: ChoiceProps & { value: string; onChange: (value: string) => void }) {
  const name = useId()
  return <div role="radiogroup" aria-label={label} className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
    {options.map((option, index) => <label key={option.value} className={cn('inline-flex items-center gap-2 text-sm', (disabled || option.disabled) && 'text-muted-foreground')}>
      <input id={index === 0 ? id : undefined} aria-label={option.label} className={choiceCls} type="radio" name={name} value={option.value}
        checked={value === option.value} disabled={disabled || option.disabled} onChange={() => onChange(option.value)} />
      {option.label}
    </label>)}
  </div>
}

export function CheckboxGroup({ id, label, options, value, onChange, disabled }: ChoiceProps & { value: string[]; onChange: (value: string[]) => void }) {
  return <div role="group" aria-label={label} className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-2">
    {options.map((option, index) => <label key={option.value} className={cn('inline-flex items-center gap-2 text-sm', (disabled || option.disabled) && 'text-muted-foreground')}>
      <Checkbox id={index === 0 ? id : undefined} aria-label={option.label} checked={value.includes(option.value)} disabled={disabled || option.disabled}
        onChange={checked => onChange(checked ? [...value, option.value] : value.filter(item => item !== option.value))} />
      {option.label}
    </label>)}
  </div>
}

export function TagsInput({ id, label, value, onChange, maxLength, inline = false }: { id?: string; label: string; value: string[]; onChange: (value: string[]) => void; maxLength?: number; inline?: boolean }) {
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const add = () => {
    const tag = draft.trim()
    if (tag && !value.includes(tag)) onChange([...value, tag])
    setDraft('')
  }
  return <div data-tags-input={inline ? "inline" : "stacked"} className={inline ? cn(controlCls, "flex h-auto min-h-8 flex-wrap items-center gap-1 p-1 focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/20 has-[:disabled]:bg-muted") : "flex flex-col gap-2"}>
    {value.length > 0 && <ul aria-label={`${label} selected items`} className={inline ? "contents" : "m-0 flex list-none flex-wrap gap-1 p-0"}>
      {value.map((tag, index) => <li key={`${index}-${tag}`} className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-secondary py-0.5 pl-2 pr-0.5 text-xs">
        <span className="break-all">{tag}</span>
        <button type="button" aria-label={`Remove ${tag}`} className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border-0 bg-transparent p-0 text-muted-foreground hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
          onClick={() => { onChange(value.filter((_, i) => i !== index)); input.current?.focus() }}><RiCloseLine aria-hidden="true" className="h-3.5 w-3.5" /></button>
      </li>)}
    </ul>}
    <div className={inline ? "min-w-0 flex-[1_1_10rem]" : "flex gap-2"}>
      <Input ref={input} id={id} maxLength={maxLength} aria-label={label} className={cn("min-w-0 flex-1", inline && "h-7 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0")} placeholder="Type a tag and press Enter" value={draft} onChange={event => setDraft(event.target.value)}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter') { event.preventDefault(); add() }
        }} />
      {!inline && <Button type="button" variant="secondary" aria-label={`Add ${label}`} disabled={!draft.trim()} onClick={add}>Add</Button>}
    </div>
  </div>
}

/** Only the editor changes scale. State, submission and Agent input always contain a ratio. */
export function percentText(value: unknown): string {
  if (value === '' || value == null || !Number.isFinite(Number(value))) return ''
  return String(Number((Number(value) * 100).toPrecision(15)))
}

export function PercentInput({ id, label, value, onChange }: { id?: string; label: string; value: unknown; onChange: (value: unknown) => void }) {
  return <div className="relative">
    <Input id={id} aria-label={label} className="min-w-0 pr-9" type="number" step="any" value={percentText(value)}
      onChange={event => onChange(event.target.value === '' ? '' : Number((Number(event.target.value) / 100).toPrecision(15)))} />
    <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-muted-foreground">%</span>
  </div>
}
