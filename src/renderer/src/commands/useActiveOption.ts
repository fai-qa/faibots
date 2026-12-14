import { useLayoutEffect, useState } from 'react'

/** Keep a choice on the same resource while a live list changes. If a selected
 * row disappears, Enter must not confirm the row that took its place. */
export function useActiveOption(options: readonly { id: string }[], context: string) {
  const [current, set] = useState<{ context: string; id: string }>()
  const selected = current?.context === context ? current.id : undefined
  const first = options[0]?.id
  useLayoutEffect(() => {
    if (!selected && first && first !== 'workflow-loading' && first !== 'skill-loading') set({ context, id: first })
    else if (current && current.context !== context) set(undefined)
  }, [context, selected, first, current])
  return {
    active: selected ? options.findIndex(item => item.id === selected) : options.length ? 0 : -1,
    highlight(index: number) {
      const id = options[index]?.id
      if (id && id !== selected) set({ context, id })
    }
  }
}
