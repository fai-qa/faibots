import { useEffect, useState, useRef, type PointerEvent } from 'react'
import type { CapturePreview, CaptureRegion } from '@shared/capture'
import { invoke, errorMessage } from '../../lib/bridge'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'

type CropDraft = Record<keyof CaptureRegion, string>
type Phase = 'list' | 'select' | 'save' | null
const fields = [['x', 'Left (x)'], ['y', 'Top (y)'], ['width', 'Width'], ['height', 'Height']] as const

export function ContextCapture({ onClose, onAttach }: { onClose: () => void; onAttach: (path: string) => void }) {
  const [previews, setPreviews] = useState<CapturePreview[]>([]), [selected, setSelected] = useState<CapturePreview>()
  const [sourceToken, setSourceToken] = useState(''), [draft, setDraft] = useState<CropDraft>()
  const [error, setError] = useState(''), [phase, setPhase] = useState<Phase>(null), [expired, setExpired] = useState(false)
  const mode = useRef<Phase>(null), live = useRef(true), generation = useRef(0)
  const origin = useRef<{ x: number; y: number } | undefined>(undefined)
  const close = () => { if (mode.current !== 'save') onClose() }
  const start = (next: Phase) => { mode.current = next; setPhase(next); setError(''); return ++generation.current }
  const current = (request: number) => live.current && request === generation.current
  const finish = (request: number) => { if (current(request)) { mode.current = null; setPhase(null) } }

  const refreshList = async () => {
    if (mode.current) return
    const request = start('list')
    setSelected(undefined); setSourceToken(''); setDraft(undefined); setPreviews([]); setExpired(false); origin.current = undefined
    try { const rows = await invoke('capture:previews', undefined); if (current(request)) setPreviews(rows) }
    catch (e) { if (current(request)) setError(errorMessage(e)) }
    finally { finish(request) }
  }
  const select = async (token: string, source = token) => {
    if (mode.current) return
    setSourceToken(source); setDraft(undefined); origin.current = undefined
    if (!token) { setSelected(undefined); setExpired(false); return }
    const request = start('select')
    const refreshing = token === selected?.token
    setExpired(refreshing)
    if (!refreshing) setSelected(undefined)
    try { const image = await invoke('capture:select', { token }); if (current(request)) { setSelected(image); setExpired(false) } }
    catch (e) { if (current(request)) setError(errorMessage(e)) }
    finally { finish(request) }
  }
  useEffect(() => {
    live.current = true; mode.current = null
    void refreshList()
    return () => { live.current = false; generation.current++; void invoke('capture:discard', undefined).catch(() => {}) }
  }, [])
  useEffect(() => {
    if (!selected) return
    const delay = Math.max(0, (selected.expiresAt ?? Date.now() + 120_000) - Date.now())
    const timer = setTimeout(() => setExpired(true), delay)
    return () => clearTimeout(timer)
  }, [selected])

  const values: CropDraft = draft ?? { x: '0', y: '0', width: String(selected?.width ?? 0), height: String(selected?.height ?? 0) }
  const crop: CaptureRegion = { x: Number(values.x), y: Number(values.y), width: Number(values.width), height: Number(values.height) }
  const valid = !!selected && fields.every(([key]) => /^\d+$/.test(values[key]) && Number.isSafeInteger(crop[key])) &&
    crop.x >= 0 && crop.y >= 0 && crop.width >= 1 && crop.height >= 1 && crop.x + crop.width <= selected.width && crop.y + crop.height <= selected.height
  const region = draft && valid ? crop : undefined
  const point = (event: PointerEvent<HTMLImageElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    if (!selected || !box.width || !box.height) return
    return { x: Math.max(0, Math.min(selected.width, Math.floor((event.clientX - box.left) / box.width * selected.width))),
      y: Math.max(0, Math.min(selected.height, Math.floor((event.clientY - box.top) / box.height * selected.height))) }
  }
  const drag = (event: PointerEvent<HTMLImageElement>) => {
    if (phase || expired) return
    const end = point(event), begin = origin.current
    if (!begin || !end) return
    const width = Math.abs(end.x - begin.x), height = Math.abs(end.y - begin.y)
    if (width && height) setDraft({ x: String(Math.min(end.x, begin.x)), y: String(Math.min(end.y, begin.y)), width: String(width), height: String(height) })
  }
  const save = async () => {
    if (!selected || mode.current || expired || !valid) return
    const request = start('save')
    try {
      const result = await invoke('capture:save', { token: selected.token, region })
      if (current(request)) { onAttach(result.path); onClose() }
    } catch (e) { if (current(request)) { const message = errorMessage(e); setError(message); if (/expired/i.test(message)) setExpired(true) } }
    finally { finish(request) }
  }
  return <Dialog title="Capture context" onClose={close} width={900} footer={<>
    <Button disabled={phase === 'save'} onClick={close}>Cancel</Button>
    <Button disabled={!selected || !!phase || expired || !valid} onClick={() => void save()}>Attach capture</Button>
  </>}>
    <div className="space-y-3 p-4" aria-busy={!!phase}>
      <p className="text-xs text-fg-3">Choose a window or screen, then review its still image. Drag to crop or enter a region in pixels. The image is attached to your draft and sent only when you send the message.</p>
      {error && <p role="alert" className="text-danger-fg">{error}</p>}
      <div className="flex items-center gap-2">
        <select aria-label="Window or screen to capture" disabled={!!phase} className="min-w-0 flex-1 rounded bg-pane p-2" value={sourceToken} onChange={e => void select(e.target.value)}>
          <option value="">Choose window or screen</option>{previews.map(p => <option key={p.token} value={p.token}>{p.name}</option>)}
        </select>
        <Button disabled={!!phase} onClick={() => void refreshList()}>Refresh list</Button>
      </div>
      <p role="status" className="text-xs text-fg-3">{phase === 'list' ? 'Finding windows and screens…' : phase === 'select' ? 'Capturing selected image…' : phase === 'save' ? 'Attaching reviewed image…' : expired ? error ? 'Refresh the image before attaching it.' : 'Capture expired. Refresh the image before attaching it.' : selected ? `${selected.width} × ${selected.height} pixels. Refresh the image if the source has changed.` : !previews.length && !error ? 'No capture sources available. Open a window, then refresh the list.' : 'Select a source to review its image.'}</p>
      {selected && <>
        <div className="relative inline-block max-w-full select-none overflow-hidden rounded border border-line-soft">
          <img src={selected.image} alt={`Capture of ${selected.name}`} draggable={false} className="block max-h-[40vh] max-w-full touch-none"
            onPointerDown={e => { if (phase || expired || e.button !== 0) return; origin.current = point(e); setDraft(undefined); e.currentTarget.setPointerCapture?.(e.pointerId) }}
            onPointerMove={drag} onPointerUp={e => { drag(e); origin.current = undefined }} onPointerCancel={() => { origin.current = undefined; setDraft(undefined) }} />
          {region && <div aria-hidden="true" className="pointer-events-none absolute border-2 border-ink bg-ink/15" style={{ left: `${region.x / selected.width * 100}%`, top: `${region.y / selected.height * 100}%`, width: `${region.width / selected.width * 100}%`, height: `${region.height / selected.height * 100}%` }} />}
        </div>
        <fieldset disabled={!!phase || expired} className="space-y-2">
          <legend className="text-xs font-medium">Crop region (pixels)</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{fields.map(([key, label]) => <label key={key} className="text-xs">{label}<input aria-label={label} type="number" step="1" min={key === 'width' || key === 'height' ? 1 : 0} max={key === 'x' || key === 'width' ? selected.width : selected.height}
            className="mt-1 w-full rounded border border-line bg-pane p-2" value={values[key]} aria-invalid={!valid} onInput={e => setDraft({ ...values, [key]: e.currentTarget.value })} /></label>)}</div>
          {!valid && <p role="alert" className="text-xs text-danger-fg">Enter whole pixels inside the image. Width and height must be at least 1.</p>}
          <Button size="sm" disabled={!!phase || expired || !draft} onClick={() => setDraft(undefined)}>Use full image</Button>
        </fieldset>
        <Button disabled={!!phase} onClick={() => void select(selected.token, sourceToken)}>Refresh image</Button>
      </>}
    </div>
  </Dialog>
}
