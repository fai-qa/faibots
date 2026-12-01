import { useEffect, useState, useRef } from 'react'
import type { CapturePreview, CaptureRegion } from '@shared/capture'
import { invoke, errorMessage } from '../../lib/bridge'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'

export function ContextCapture({ onClose, onAttach }: { onClose: () => void; onAttach: (path: string) => void }) {
  const [previews, setPreviews] = useState<CapturePreview[]>([]), [selected, setSelected] = useState<CapturePreview>()
  const [region, setRegion] = useState<CaptureRegion>(), [origin, setOrigin] = useState<{ x: number; y: number }>()
  const busy = useRef(false), live = useRef(true)
  const close = () => { if (!busy.current) onClose() }
  const [error, setError] = useState(''), [pending, setPending] = useState(false)
  useEffect(() => {
    let alive = true; live.current = true
    void invoke('capture:previews', undefined).then(rows => { if (alive) setPreviews(rows) }).catch(e => { if (alive) setError(errorMessage(e)) })
    return () => { alive = false; live.current = false; void invoke('capture:discard', undefined).catch(() => {}) }
  }, [])
  const save = async () => {
    if (!selected || busy.current) return
    busy.current = true; setPending(true); setError('')
    try { const result = await invoke('capture:save', { token: selected.token, region }); if (live.current) { onAttach(result.path); onClose() } }
    catch (e) { setError(errorMessage(e)) } finally { busy.current = false; if (live.current) setPending(false) }
  }
  return <Dialog title="Capture context" onClose={close} width={900}>
    <div className="space-y-3 p-4">
      <p className="text-xs text-fg-3">Choose a window or screen. Optionally drag over a region to include. The image is attached to your draft; it is sent only when you send the message.</p>
      {error && <p role="alert" className="text-danger-fg">{error}</p>}
      <select aria-label="Window to capture" className="w-full rounded bg-pane p-2" value={selected?.token ?? ''} onChange={e => { setSelected(previews.find(p => p.token === e.target.value)); setRegion(undefined) }}>
        <option value="">Choose window or screen</option>{previews.map(p => <option key={p.token} value={p.token}>{p.name}</option>)}
      </select>
      {selected && <div className="relative inline-block select-none overflow-hidden rounded border border-line-soft">
        <img src={selected.image} alt={`Preview of ${selected.name}`} draggable={false} className="block max-h-[50vh] max-w-full"
          onPointerDown={e => {
            const box = e.currentTarget.getBoundingClientRect()
            const point = { x: Math.floor((e.clientX - box.left) / box.width * selected.width), y: Math.floor((e.clientY - box.top) / box.height * selected.height) }
            setOrigin(point); setRegion(undefined); e.currentTarget.setPointerCapture(e.pointerId)
          }}
          onPointerUp={e => {
            if (!origin) return
            const box = e.currentTarget.getBoundingClientRect()
            const x = Math.max(0, Math.min(selected.width, Math.floor((e.clientX - box.left) / box.width * selected.width)))
            const y = Math.max(0, Math.min(selected.height, Math.floor((e.clientY - box.top) / box.height * selected.height)))
            if (Math.abs(x - origin.x) > 2 && Math.abs(y - origin.y) > 2) setRegion({ x: Math.min(x, origin.x), y: Math.min(y, origin.y), width: Math.abs(x - origin.x), height: Math.abs(y - origin.y) })
            setOrigin(undefined)
          }} />
        {region && <div className="pointer-events-none absolute border-2 border-ink bg-ink/15" style={{ left: `${region.x / selected.width * 100}%`, top: `${region.y / selected.height * 100}%`, width: `${region.width / selected.width * 100}%`, height: `${region.height / selected.height * 100}%` }} />}
      </div>}
      {region && <p className="text-xs">Selected region: {region.width} × {region.height} at {region.x}, {region.y}. <button type="button" onClick={() => setRegion(undefined)}>Use full image</button></p>}
      <div className="flex gap-2"><Button disabled={pending} onClick={close}>Cancel</Button><Button disabled={!selected || pending} onClick={() => void save()}>Attach capture</Button></div>
    </div>
  </Dialog>
}
