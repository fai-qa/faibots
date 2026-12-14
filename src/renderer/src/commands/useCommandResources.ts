import { useCallback, useEffect, useState } from 'react'
import type { Workflow } from '@shared/workflows'
import { invoke, on } from '../lib/bridge'
import { useData } from '../store/data'

type WorkflowState = { state: 'loading' | 'error' | 'ready'; items: Workflow[] }

/** While a command surface is open, consume committed changes, never poll or
 * probe a provider. Late responses cannot restore an older workflow list. */
export function useCommandResources(enabled: boolean) {
  const projects = useData(s => s.projects)
  const bots = useData(s => s.botMap)
  const [workflows, set] = useState<WorkflowState>({ state: 'loading', items: [] })
  const [revision, update] = useState(0)
  const refresh = useCallback(() => update(n => n + 1), [])
  useEffect(() => {
    if (!enabled) return
    let active = true
    const dispose = on('workflows:changed', () => {
      active = false
      set({ state: 'loading', items: [] })
      refresh()
    })
    set({ state: 'loading', items: [] })
    void invoke('workflows:list', undefined).then(items => {
      if (active) set({ state: 'ready', items })
    }).catch(() => {
      if (active) set({ state: 'error', items: [] })
    })
    return () => { active = false; dispose() }
  }, [enabled, revision, refresh])
  return { projects, bots, workflows, refresh }
}

export type CommandResources = ReturnType<typeof useCommandResources>
