import { useMemo } from 'react'
import { useCommandResources } from '../../commands/useCommandResources'
import { invoke } from '../../lib/bridge'
import { useAsync } from '../../lib/hooks'
import { useData } from '../../store/data'
import { listings } from './resources'

// Each source can fail and be retried independently. Never present a stale
// installation state as current when the matching source failed to refresh.
export function useListings() {
  const { bots, workflows, plugins, refresh, refreshPlugins, connections, providers, settings } = useCommandResources(true)
  const revision = useData(s => s.versions.skills)
  const catalog = useAsync(() => invoke('marketplace:list', undefined), [bots])
  const library = useAsync(() => invoke('skills:list', {}), [revision])
  const bundles = useAsync(() => invoke('plugins:catalog', undefined), [])
  const available = catalog.error || catalog.loading ? undefined : catalog.data
  const skills = library.error || library.loading ? undefined : library.data
  const included = bundles.error || bundles.loading || plugins.state !== 'ready' ? undefined : bundles.data
  const rows = useMemo(() => listings({
    catalog: available ?? [], bots, providers, settings, connections, bundles: included ?? [],
    plugins: plugins.items, skills: skills ?? [], workflows: workflows.items
  }), [available, bots, providers, settings, connections, included, plugins.items, skills, workflows.items])
  const loading = catalog.loading || library.loading || bundles.loading || workflows.state === 'loading' || plugins.state === 'loading'
  const failures = [
    { label: 'Marketplace bots', failed: catalog.error, retry: catalog.reload },
    { label: 'Skills', failed: library.error, retry: library.reload },
    { label: 'Included bundles', failed: bundles.error, retry: bundles.reload },
    { label: 'Installed bundles', failed: plugins.state === 'error', retry: refreshPlugins },
    { label: 'Workflows', failed: workflows.state === 'error', retry: refresh }
  ].filter(item => item.failed)
  return { rows, loading, failures }
}
