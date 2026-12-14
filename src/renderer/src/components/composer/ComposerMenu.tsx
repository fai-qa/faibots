import { ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'

export interface Suggestion {
  id: string
  title: string
  detail: string
  icon: ReactNode
  badge?: string
  unavailable?: string
  next?: boolean
  choose: () => void
}

interface Props {
  id: string
  title: string
  items: Suggestion[]
  active: number
  onHover: (index: number) => void
  empty: string
}

/** Keep focus and composition in the real textarea. The active descendant
 * points into this list, including when a selection opens another level. */
export function ComposerMenu({ id, title, items, active, onHover, empty }: Props) {
  const popover = useRef<HTMLDivElement>(null)
  const [limit, setLimit] = useState(360)
  useLayoutEffect(() => {
    const anchor = popover.current?.parentElement
    if (!anchor) return
    const measure = () => setLimit(Math.min(380, Math.max(100, anchor.getBoundingClientRect().top - 78)))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(anchor)
    window.addEventListener('resize', measure)
    return () => { observer.disconnect(); window.removeEventListener('resize', measure) }
  }, [])
  useLayoutEffect(() => {
    const list = popover.current?.querySelector('[role="listbox"]')
    const match = list?.children[active] as HTMLElement | undefined
    if (!match || !list) return
    const row = match.getBoundingClientRect()
    const box = list.getBoundingClientRect()
    if (row.bottom > box.bottom) list.scrollTop += row.bottom - box.bottom
    else if (row.top < box.top) list.scrollTop -= box.top - row.top
  }, [active, title, items.length, limit])
  return (
    <div ref={popover} onMouseDown={event => event.preventDefault()}
      className="pop-in absolute bottom-full start-0 z-30 mb-2 flex w-[450px] max-w-full flex-col overflow-hidden rounded-card border border-line-strong bg-elevated shadow-pop"
      style={{ maxHeight: limit }}>
      <div className="flex shrink-0 items-center justify-between gap-3 px-3 pb-1.5 pt-2.5 text-[12px] text-fg-3">
        <span className="truncate font-medium">{title}</span>
        <span className="shrink-0 text-[11px]" aria-hidden="true">↑ ↓ &nbsp; Enter &nbsp; Esc</span>
      </div>
      <div className="scroll-y min-h-0 p-1 pt-0" role="listbox" aria-label={title} id={id}>
        {items.map((item, index) => (
          <button key={item.id} type="button" role="option" id={id + '-' + index} tabIndex={-1}
            aria-selected={active === index} aria-disabled={!!item.unavailable} aria-label={item.title}
            aria-description={[item.badge, item.unavailable ?? item.detail].filter(Boolean).join('. ')}
            onPointerMove={() => onHover(index)} onClick={() => { if (!item.unavailable) item.choose() }}
            className={clsx('flex w-full items-center gap-2.5 rounded-inner px-2.5 py-2 text-start',
              active === index && 'bg-active', item.unavailable && 'cursor-default text-fg-3')}>
            <span className="flex size-7 shrink-0 items-center justify-center text-fg-2">{item.icon}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-[13px]">
                <bdi className="min-w-0 truncate font-medium">{item.title}</bdi>
                {item.badge && <span className="shrink-0 text-[11px] text-fg-3">{item.badge}</span>}
              </span>
              <span dir="auto" className="block truncate text-[12px] text-fg-3" title={item.unavailable ?? item.detail}>
                {item.unavailable ?? item.detail}
              </span>
            </span>
            {item.next && <ChevronRight size={15} className="shrink-0 text-fg-4" aria-hidden="true" />}
          </button>
        ))}
      </div>
      <div className={items.length ? 'sr-only' : 'px-3 pb-3 text-[12px] text-fg-3'} role="status">
        {items.length ? `${items.length} options. Use the arrow keys and Enter. Escape closes the list.` : empty}
      </div>
    </div>
  )
}
