/** FileField owns the view/edit interaction. UploadCell is deliberately edit-only. */
import { useEffect, useRef, useState } from 'react'
import { attHref, deleteFile, localPathOf, runnerFileHref, uploadFile, type Attachment } from './upload'
import { RiAddLine, RiAttachment2Line, RiCloseLine, RiErrorWarningLine } from './remix-icons'

export type FileFieldMode = 'view' | 'edit'

const nameOf = (a: Attachment) => a.name || (a.path || '').split('/').pop() || '附件'

export function FileField({
  slug, value, onChange, mode = 'edit', allowModeSwitch = false, accept, maxSizeMb, maxCount,
}: {
  slug: string
  value: Attachment[]
  onChange?: (value: Attachment[]) => void
  mode?: FileFieldMode
  allowModeSwitch?: boolean
  accept?: string
  maxSizeMb?: number
  maxCount?: number
}) {
  const [currentMode, setCurrentMode] = useState<FileFieldMode>(mode)
  useEffect(() => setCurrentMode(mode), [mode])
  const files = value || []
  return (
    <div className="flex flex-col gap-1">
      {allowModeSwitch && onChange && (
        <div className="flex gap-1">
          {(['view', 'edit'] as FileFieldMode[]).map((next) => (
            <button key={next} type="button" onClick={() => setCurrentMode(next)}
              className={`cursor-pointer rounded-md border px-2 py-0.5 text-xs ${currentMode === next ? 'border-primary text-primary' : 'border-border text-muted-foreground'}`}>
              {next === 'view' ? '查看' : '编辑'}
            </button>
          ))}
        </div>
      )}
      {currentMode === 'view' || !onChange
        ? <FileView slug={slug} value={files} />
        : <UploadCell slug={slug} value={files} onChange={onChange} accept={accept} maxSizeMb={maxSizeMb} maxCount={maxCount} />}
    </div>
  )
}

export function FileView({ slug, value }: { slug: string; value: Attachment[] }) {
  if (!value.length) return <span className="text-sm text-muted-foreground">—</span>
  return (
    <div className="flex flex-col gap-0.5">
      {value.map((a, i) => (
        <a key={`${a.fileId || a.key || a.path || a.url || 'attachment'}-${i}`} href={attHref(a, slug)} target="_blank" rel="noreferrer" title={nameOf(a)}
          className="inline-flex max-w-60 items-center gap-1 truncate text-xs text-primary no-underline">
          <RiAttachment2Line className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{nameOf(a)}</span>
        </a>
      ))}
    </div>
  )
}

/** Edit-only child. It never decides whether a value is viewable by another application user. */
export function UploadCell({ slug, value, onChange, accept, maxSizeMb, maxCount }: {
  slug: string
  value: Attachment[]
  onChange: (value: Attachment[]) => void
  accept?: string
  maxSizeMb?: number
  maxCount?: number
}) {
  const ref = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const digestingRef = useRef(false)
  useEffect(() => {
    if (!slug) return
    const hasPending = value.some((a) => localPathOf(a) && !a.error)
    if (!hasPending || digestingRef.current) return
    digestingRef.current = true
    setBusy(true)
    ;(async () => {
      const next = await Promise.all(value.map(async (a) => {
        const path = localPathOf(a)
        if (!path || a.error) return a
        try {
          const res = await fetch(runnerFileHref(path))
          if (!res.ok) throw new Error(`取本地文件失败(${res.status})`)
          const blob = await res.blob()
          const file = new File([blob], nameOf(a), { type: blob.type || 'application/octet-stream' })
          return await uploadFile(slug, file)
        } catch (e) {
          return { ...a, error: String((e as Error).message || e) }
        }
      }))
      onChange(next)
      setBusy(false)
      digestingRef.current = false
    })()
  }, [value, slug, onChange])

  async function pick(files: FileList | null) {
    if (!files?.length) return
    const selected = Array.from(files)
    if (maxCount && value.length + selected.length > maxCount) {
      setErr(`最多上传 ${maxCount} 个附件`)
      return
    }
    if (maxSizeMb && selected.some((file) => file.size > maxSizeMb * 1024 * 1024)) {
      setErr(`单个附件不能超过 ${maxSizeMb}MB`)
      return
    }
    setBusy(true)
    setErr(null)
    try {
      const added: Attachment[] = []
      for (const file of selected) added.push(await uploadFile(slug, file))
      onChange([...value, ...added])
    } catch (e) {
      setErr(String((e as Error).message || e))
    } finally {
      setBusy(false)
      if (ref.current) ref.current.value = ''
    }
  }

  async function remove(index: number) {
    const attachment = value[index]
    setBusy(true)
    setErr(null)
    try {
      const fileId = attachment.fileId || attachment.key
      if (fileId && slug) await deleteFile(slug, fileId)
      onChange(value.filter((_, itemIndex) => itemIndex !== index))
    } catch (e) {
      setErr(String((e as Error).message || e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-1">
      {value.map((a, i) => (
        <span key={`${a.fileId || a.key || a.path || a.url || 'attachment'}-${i}`} className="inline-flex items-center gap-0.5 rounded-md bg-secondary px-1.5 py-0.5 text-xs">
          <a href={attHref(a, slug)} target="_blank" rel="noreferrer" title={a.error ? `${nameOf(a)}（固化失败：${a.error}）` : nameOf(a)}
            className="inline-flex max-w-30 items-center gap-1 truncate text-foreground no-underline">
            {a.error
              ? <RiErrorWarningLine className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
              : <RiAttachment2Line className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
            <span className="truncate">{nameOf(a)}</span>
          </a>
          <button type="button" disabled={busy} onClick={() => remove(i)} title="移除"
            className="inline-flex h-5 w-5 cursor-pointer items-center justify-center border-none bg-transparent text-muted-foreground">
            <RiCloseLine className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </span>
      ))}
      <input ref={ref} type="file" multiple hidden accept={accept} onChange={(event) => pick(event.target.files)} />
      <button type="button" onClick={() => ref.current?.click()} disabled={busy || !slug}
        className="inline-flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-md border border-dashed border-border bg-transparent px-2 py-0.5 text-xs text-muted-foreground">
        {!busy && <RiAddLine className="h-3.5 w-3.5" aria-hidden="true" />}
        {busy ? '上传中…' : '上传'}
      </button>
      {err && <span className="text-[11px] text-destructive">{err}</span>}
    </div>
  )
}
