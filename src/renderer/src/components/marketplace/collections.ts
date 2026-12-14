import type { Listing, Scope } from './resources'

// Editorial picks. No telemetry, account lookups or personal usage ranking.
const popular = ['google-drive', 'gmail', 'outlook', 'notion', 'github', 'slack',
  'figma', 'linear', 'google-calendar', 'google-sheets', 'google-slides', 'microsoft-learn']
const newApps = ['microsoft-teams', 'canva', 'zoom', 'monday', 'excel', 'google-docs', 'dropbox', 'gitlab']

export interface Collection {
  title: string
  items: Listing[]
  preview?: number
}

/** The filtered list is already ranked. Keep that order for searches and filters.
 * Section headings never mix user-defined categories with the curated groups. */
export function collections(rows: Listing[], scope: Scope): Collection[] {
  if (scope !== 'All' && scope !== 'Plugins & apps' && scope !== 'Apps') return [{ title: '', items: rows }]
  const sections: Collection[] = []
  const remaining = new Set(rows)
  const take = (title: string, items: Listing[], preview?: number) => {
    if (!items.length) return
    sections.push({ title, items, preview: scope === 'All' ? preview : undefined })
    items.forEach(item => remaining.delete(item))
  }
  const select = (predicate: (row: Listing) => boolean) => [...remaining].filter(predicate)
  const apps = new Map(rows.filter(row => row.destination.kind === 'app').map(row => [row.key, row]))
  const picks = (ids: string[]) => ids.flatMap(id => apps.get('app:' + id) ?? []).filter(row => remaining.has(row))
  take('Popular', picks(popular), 6)
  take('New & noteworthy', picks(newApps), 6)
  take('Plugins', select(row => row.group === 'Plugins'), 6)
  take('Small business', select(row => row.destination.kind === 'app' && row.category === 'Business'), 6)
  take('Featured bots', select(row => row.group === 'Bots' && !!row.featured), 6)
  take('Project planning', select(row => row.destination.kind === 'app' && row.category === 'Planning'), 6)
  take('More apps', select(row => row.destination.kind === 'app'), 6)
  take('Saved connections', select(row => row.destination.kind === 'server'), 6)
  take('Built-in tools', select(row => row.group === 'Apps'), 6)
  for (const group of ['Bots', 'Skills', 'Workflows']) {
    take(group, select(row => row.group === group), 6)
  }
  return sections
}
