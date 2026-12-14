import { expect, it } from 'vitest'
import { projectNames } from './distinct-names'

it('keeps the original labels for unique names and avoids collisions with literal project names', () => {
  const projects = [
    { id: 'a-01152324', name: 'Quarterly' },
    { id: 'b-22345678', name: 'Quarterly' },
    { id: 'c-32345678', name: 'Quarterly · 01152324' },
    { id: 'd-42345678', name: 'Quarterly · a-01152324' }
  ]
  const labels = projectNames(projects)
  expect(labels.get(projects[2]!.id)).toBe(projects[2]!.name)
  expect(new Set(labels.values()).size).toBe(projects.length)
  expect(projectNames([...projects].reverse())).toEqual(labels)
})

it('distinguishes similar bilingual names even if their short references match', () => {
  const labels = projectNames([
    { id: 'a-11111111', name: 'Report   تقرير' },
    { id: 'b-11111111', name: 'report تقرير' },
    { id: 'c-22222222', name: 'Project' }
  ])
  expect([...labels.values()]).toEqual(['Report   تقرير · a-11111111', 'report تقرير · b-11111111', 'Project'])
})
