/** Use the same short reference throughout a workspace. Names are display only. */
export function distinctNames<T extends { id: string }>(items: readonly T[], nameOf: (item: T) => string) {
  const normalize = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()
  const groups = new Map<string, T[]>()
  for (const item of items) {
    const key = normalize(nameOf(item))
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  const reserved = new Set(groups.keys())
  const labels = new Map<string, string>()
  for (const group of groups.values()) {
    const short = new Set(group.map(item => item.id.slice(-8))).size === group.length
    for (const item of group) {
      const name = nameOf(item)
      let label = name
      if (group.length > 1) {
        label += ' · ' + (short ? item.id.slice(-8) : item.id)
        // Someone can name a third project after one of the generated labels.
        for (let n = 1; reserved.has(normalize(label)); n++)
          label = name + ' · ' + item.id + (n === 1 ? '' : ' (' + n + ')')
        reserved.add(normalize(label))
      }
      labels.set(item.id, label)
    }
  }
  return labels
}

export const projectNames = (projects: readonly { id: string; name: string }[]) =>
  distinctNames(projects, project => project.name)
