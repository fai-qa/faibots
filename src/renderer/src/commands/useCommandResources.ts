import { useCallback, useEffect, useState } from 'react'
import { invoke, on } from '../lib/bridge'
import { useData } from '../store/data'

type ResourceState<T> = { state: 'loading' | 'error' | 'ready'; items: T[] }

const workflows = () => invoke('workflows:list', undefined)
const bundles = () => invoke('plugins:directory', undefined)

/** Only while a command surface is open. Subscribe before reading and discard late
 * responses, including a pre-change list that arrives before the next render. */
function useLiveList<T>(enabled: boolean, channel: 'workflows:changed' | 'plugins:changed', load: () => Promise<T[]>) {
  const [value, set] = useState<ResourceState<T>>({ state: 'loading', items: [] })
  const [revision, update] = useState(0)
  const refresh = useCallback(() => update(n => n + 1), [])
  useEffect(() => {
    if (!enabled) {
      // The picker may stay mounted while closed. Never show the last session's
      // results for a frame on reopening after a rename or removal.
      set(previous => previous.state === 'loading' ? previous : { state: 'loading', items: [] })
      return
    }
    let active = true
    const dispose = on(channel, () => {
      active = false
      set({ state: 'loading', items: [] })
      refresh()
    })
    set({ state: 'loading', items: [] })
    void load().then(items => {
      if (active) set({ state: 'ready', items })
    }).catch(() => {
      if (active) set({ state: 'error', items: [] })
    })
    return () => { active = false; dispose() }
  }, [enabled, channel, load, revision, refresh])
  return { value, refresh }
}

export function useCommandResources(enabled: boolean) {
  const projects = useData(s => s.projects)
  const bots = useData(s => s.botMap)
  const providers = useData(s => s.providers)
  const settings = useData(s => s.settings)
  const connections = useData(s => s.mcp)
  const flows = useLiveList(enabled, 'workflows:changed', workflows)
  const plugins = useLiveList(enabled, 'plugins:changed', bundles)
  return { projects, bots, providers, settings, connections, workflows: flows.value, refresh: flows.refresh, plugins: plugins.value, refreshPlugins: plugins.refresh }
}

export type CommandResources = ReturnType<typeof useCommandResources>
