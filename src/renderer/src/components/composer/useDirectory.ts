import { useEffect, useState } from 'react'
import type { DirectoryItem } from '@shared/team'
import { invoke, on } from '../../lib/bridge'
import { useData } from '../../store/data'

/** Passive metadata while a picker, selection or review is visible. No polling. */
export function useDirectory(enabled: boolean) {
  const bots = useData(state => state.bots)
  const providers = useData(state => state.providers)
  const settings = useData(state => state.settings)
  const connections = useData(state => state.mcp)
  const [items, setItems] = useState(new Map<string, DirectoryItem>())
  const [version, reload] = useState(0)
  const [error, setError] = useState(false)
  useEffect(() => {
    if (enabled) return on('skills:changed', () => reload(n => n + 1))
  }, [enabled])
  useEffect(() => {
    if (!enabled) return
    let current = true
    void invoke('team:directory', undefined).then(rows => {
      if (!current) return
      setItems(new Map(rows.map(row => [row.botId, row])))
      setError(false)
    }).catch(() => {
      if (!current) return
      setItems(new Map())
      setError(true)
    })
    return () => { current = false }
  }, [enabled, bots, providers, settings, connections, version])
  return { items, error, retry: () => reload(n => n + 1) }
}
