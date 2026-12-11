import { ArrowDown, ArrowUp, GripVertical, Undo2 } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import type { DashboardCard } from '@shared/dashboard'
import { moveCardTo, type DashboardMove } from '@shared/dashboard-order'
import { errorMessage, invoke } from '../../lib/bridge'
import { Button, IconButton } from '../ui/Button'
import { panel } from './insight-ui'

interface Placing {
  id: string
  target: number
  before: string[]
  mode: 'pointer' | 'keyboard'
}
interface PointerMove {
  id: string
  before: string[]
  handle: HTMLButtonElement
  pointerId: number
  initialX: number
  initialY: number
  x: number
  y: number
  started: boolean
  lastTarget?: number
  frame?: number
}

export function DashboardCardGrid({ cards, edit, changing, body, editControls, reload }: {
  cards: DashboardCard[]
  edit: boolean
  changing: boolean
  body: (card: DashboardCard) => ReactNode
  editControls: (card: DashboardCard) => ReactNode
  reload: () => void
}) {
  const [placing, setPlacing] = useState<Placing>()
  const [undo, setUndo] = useState<DashboardMove>()
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const inFlight = useRef(false)
  const pointer = useRef<PointerMove | undefined>(undefined)
  const grid = useRef<HTMLDivElement>(null)
  const suppressClick = useRef(false)
  const helpId = useId()
  const order = cards.map(card => card.id)
  const signature = JSON.stringify(order)
  const canUndo = undo && JSON.stringify(undo.before) === signature
  useEffect(() => {
    setPlacing(undefined)
    setUndo(previous => previous && JSON.stringify(previous.before) === signature ? previous : undefined)
    return releasePointer
  }, [signature])
  const blocked = saving || changing
  function releasePointer() {
    const p = pointer.current
    if (!p) return
    pointer.current = undefined
    if (p.frame !== undefined) window.cancelAnimationFrame(p.frame)
    if (p.handle.hasPointerCapture(p.pointerId)) p.handle.releasePointerCapture(p.pointerId)
  }
  function cancel() { releasePointer(); setPlacing(undefined); setNotice('Move cancelled.') }
  function cancelPointer(event: PointerEvent<HTMLButtonElement>) {
    const p = pointer.current
    if (!p || p.pointerId !== event.pointerId) return
    if (p.started) cancel()
    else releasePointer()
  }
  useEffect(() => {
    if (!placing) return
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') { event.preventDefault(); cancel() }
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [!!placing])
  function slotAt(x: number, y: number): number | undefined {
    const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-dashboard-slot]')
    if (hit && grid.current?.contains(hit)) return Number(hit.dataset.dashboardSlot)
  }
  function track(p: PointerMove) {
    if (pointer.current !== p) return
    const scroll = grid.current?.closest('section')
    if (scroll) {
      const bounds = scroll.getBoundingClientRect()
      if (p.x >= bounds.left && p.x <= bounds.right && p.y >= bounds.top && p.y <= bounds.bottom) {
        const top = p.y - bounds.top, bottom = bounds.bottom - p.y
        if (top < 48) scroll.scrollTop -= Math.ceil((48 - top) / 4)
        else if (bottom < 48) scroll.scrollTop += Math.ceil((48 - bottom) / 4)
      }
    }
    const target = slotAt(p.x, p.y)
    if (target !== undefined && target !== p.lastTarget) {
      p.lastTarget = target
      setPlacing({ id: p.id, before: p.before, mode: 'pointer', target })
    }
    p.frame = window.requestAnimationFrame(() => track(p))
  }
  function pointerDown(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (blocked || !event.isPrimary || event.button !== 0) return
    releasePointer()
    suppressClick.current = false
    event.currentTarget.setPointerCapture(event.pointerId)
    pointer.current = { id, before: order, handle: event.currentTarget, pointerId: event.pointerId,
      initialX: event.clientX, initialY: event.clientY, x: event.clientX, y: event.clientY, started: false }
  }
  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    const p = pointer.current
    if (!p || p.pointerId !== event.pointerId) return
    p.x = event.clientX; p.y = event.clientY
    if (!p.started && Math.hypot(p.x - p.initialX, p.y - p.initialY) >= 5) {
      p.started = true; suppressClick.current = true
      start(p.id, 'pointer')
      track(p)
    }
  }
  function pointerUp(event: PointerEvent<HTMLButtonElement>) {
    const p = pointer.current
    if (!p || p.pointerId !== event.pointerId) return
    releasePointer()
    if (!p.started) return
    const index = slotAt(event.clientX, event.clientY)
    if (index === undefined) cancel()
    else void save({ before: p.before, after: moveCardTo(p.before, p.id, index) })
  }
  function start(id: string, mode: Placing['mode']) {
    if (blocked || cards.length < 2) return
    setNotice('')
    setPlacing({ id, mode, before: order, target: order.indexOf(id) })
  }
  async function save(move: DashboardMove, isUndo = false) {
    setPlacing(undefined)
    if (inFlight.current || move.before.every((id, i) => move.after[i] === id)) return
    inFlight.current = true
    setSaving(true)
    try {
      await invoke('dashboard:reorder', move)
      setUndo(isUndo ? undefined : { before: move.after, after: move.before })
      setNotice(isUndo ? 'Previous card positions restored.' : 'Card position saved.')
    } catch (err) {
      setNotice(errorMessage(err))
      if (isUndo) setUndo(undefined)
    } finally {
      reload()
      inFlight.current = false
      setSaving(false)
    }
  }
  function place(target: number) {
    if (placing) void save({ before: placing.before, after: moveCardTo(placing.before, placing.id, target) })
  }
  function keyDown(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    if (!placing || placing.mode !== 'keyboard' || placing.id !== id) return
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }
    if (event.key === 'Escape') { event.preventDefault(); cancel(); return }
    const step = offsets[event.key]
    if (step !== undefined || event.key === 'Home' || event.key === 'End') {
      event.preventDefault()
      const target = step === undefined ? (event.key === 'Home' ? 0 : cards.length - 1) :
        Math.min(cards.length - 1, Math.max(0, placing.target + step))
      setPlacing({ ...placing, target })
    }
  }
  const title = (id: string) => cards.find(card => card.id === id)?.title ?? 'card'
  const selected = placing && order[placing.target]
  return <>
    <p id={helpId} className="sr-only">Drag to a card’s position, or press Enter, use the arrow keys, then Enter to place. Escape cancels.</p>
    {(cards.length > 1 || placing || notice || undo || edit) && <div className="flex min-h-8 flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-fg-2">
      <span role="status" aria-live="polite">{placing ? `Moving ${title(placing.id)} · Position ${placing.target + 1} of ${cards.length}` :
        notice || (edit ? 'Drag a card by its handle or use the move arrows.' : 'Drag a handle to rearrange cards.')}</span>
      {placing && <Button size="sm" variant="ghost" onClick={cancel}>Cancel move</Button>}
      {canUndo && !placing && <Button size="sm" variant="ghost" icon={Undo2} disabled={blocked} onClick={() => void save(undo, true)}>Undo move</Button>}
    </div>}
    <div ref={grid} className="grid grid-cols-1 gap-4 @2xl:grid-cols-2">
      {cards.map((card, index) => <article key={card.id} aria-label={card.title}
        data-dashboard-slot={index}
        className={panel + ' relative' + (card.wide ? ' @2xl:col-span-2' : '') +
          (selected === card.id ? ' ring-2 ring-focus' : '')}>
        {selected === card.id && placing?.id !== card.id && <span aria-hidden className="absolute -top-2.5 right-4 rounded-full bg-ink px-2 py-0.5 text-[10.5px] font-medium text-on-ink">Place here</span>}
        <div className="mb-4 flex items-start justify-between gap-2">
          <div className="min-w-0"><h2 className="break-words text-[16px] font-semibold leading-tight">{card.title}</h2>
            <span className="mt-1 block text-[11px] text-fg-2">{card.linkedSource ? 'Linked CSV' : card.content.kind === 'live' ? 'Live workspace data' : 'Saved snapshot'}</span></div>
          {cards.length > 1 && <IconButton icon={GripVertical} label={`Move ${card.title}`} aria-describedby={helpId} aria-pressed={placing?.id === card.id}
            disabled={blocked} className="touch-none select-none cursor-grab active:cursor-grabbing" title={`Drag ${card.title} or press Enter to move`}
            onPointerDown={event => pointerDown(event, card.id)} onPointerMove={pointerMove} onPointerUp={pointerUp}
            onPointerCancel={cancelPointer} onLostPointerCapture={cancelPointer}
            onClick={event => {
              if (suppressClick.current && event.detail > 0) return
              if (placing?.mode === 'keyboard') place(placing.id === card.id ? placing.target : index)
              else start(card.id, 'keyboard')
            }}
            onKeyDown={event => keyDown(event, card.id)} />}
        </div>
        <div className="space-y-3">{body(card)}</div>
        {edit && <div className="mt-4 flex flex-wrap gap-1 border-t border-line-soft pt-2">
          <IconButton icon={ArrowUp} label={`Move ${card.title} earlier`} disabled={blocked || index === 0}
            onClick={() => void save({ before: order, after: moveCardTo(order, card.id, index - 1) })} />
          <IconButton icon={ArrowDown} label={`Move ${card.title} later`} disabled={blocked || index === cards.length - 1}
            onClick={() => void save({ before: order, after: moveCardTo(order, card.id, index + 1) })} />
          {editControls(card)}
        </div>}
      </article>)}
    </div>
  </>
}
