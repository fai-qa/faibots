import { useId, useLayoutEffect, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { workflowStepChoices } from './WorkflowStepPanel'
import type { AddStepKind } from './workflow-editing'
import type { Point } from './workflow-canvas-model'

export function pickerPlacement(anchor: Point, size: { width: number; height: number }, width: number, height: number): Point {
  const axis = (edge: number, available: number, length: number) => {
    const origin = edge + length + 14 <= available ? edge + 6 : edge - length - 6
    return Math.max(6, Math.min(available - length - 6, origin))
  }
  return { x: axis(anchor.x, size.width, width), y: axis(anchor.y, size.height, height) }
}

export function WorkflowPortPicker({ anchor, size, add, close }: {
  anchor: Point; size: { width: number; height: number }; add: (kind: AddStepKind) => void; close: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [active, setActive] = useState(0)
  const [height, measureHeight] = useState(310)
  const id = useId()
  const width = Math.min(258, size.width - 12)
  const point = pickerPlacement(anchor, size, width, height)
  const options = workflowStepChoices.filter(item => (item.title+' '+item.detail+' '+item.group).toLowerCase().includes(query.trim().toLowerCase()))
  useLayoutEffect(() => { search.current?.focus() }, [])
  useLayoutEffect(() => {
    const element = panel.current
    if (element?.offsetHeight) measureHeight(element.offsetHeight)
  }, [options.length, size.height, width])
  useLayoutEffect(() => {
    const current = options[active]
    if (current) panel.current?.querySelector<HTMLElement>('[data-option="'+current.kind+'"]')?.scrollIntoView?.({ block:'nearest' })
  }, [active, query])
  return <div ref={panel} role="dialog" aria-label="Add connected step" className="wf-port-picker" data-canvas-controls
    style={{left:point.x, top:point.y, width, maxHeight:size.height-12}} onKeyDown={event => {
      event.stopPropagation()
      if (event.key === 'Escape') { event.preventDefault(); close(); return }
      if (event.key === 'Tab') { close(); return }
      if (!options.length) return
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault(); setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length)
      } else if (event.key === 'Enter') {
        event.preventDefault(); add(options[active]!.kind)
      }
    }}>
    <label className="wf-port-search"><Search size={15} aria-hidden="true"/><input ref={search} autoComplete="off" role="combobox" aria-expanded="true"
      aria-controls={id} aria-activedescendant={options[active] ? id+options[active]!.kind : undefined}
      aria-label="Search connected steps" placeholder="Search steps…" value={query} onChange={event => {setQuery(event.target.value); setActive(0)}}/></label>
    <div id={id} role="listbox" aria-label="Step types" className="wf-port-list">
      {(['Actions','Flow control'] as const).map(group => {
        const list = options.filter(item => item.group === group)
        return list.length ? <div role="group" aria-label={group} key={group}><h4>{group}</h4>
          {list.map(item => <button type="button" tabIndex={-1} role="option" data-option={item.kind} id={id+item.kind}
            key={item.kind} aria-selected={options[active]?.kind === item.kind} aria-label={item.title} title={item.detail}
            onPointerMove={() => setActive(options.indexOf(item))} onClick={() => add(item.kind)}>
            <span className={'wf-choice-icon wf-choice-'+item.kind}><item.icon size={16}/></span>{item.title}
          </button>)}</div> : null
      })}
      {!options.length && <p role="status">No matching steps</p>}
    </div>
  </div>
}
