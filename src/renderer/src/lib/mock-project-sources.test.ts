import { expect, it } from 'vitest'
import { createMockBridge } from './mock-bridge'

it('keeps the demo project selection unchanged when a later file is unsupported', async () => {
  const bridge = createMockBridge()
  const { id: projectId } = await bridge.invoke('projects:create', { name: 'Reports' })
  const files = (paths: string[]) => bridge.invoke('projects:attach-notes', { projectId, paths })
  const prior = await files(['approved.md'])
  await expect(files(['private.txt', 'wrong.png'])).rejects.toThrow(/not supported/)
  expect(await bridge.invoke('projects:list-sources', { projectId })).toEqual(prior)
  const more = await files(['private.txt', 'correct.PDF'])
  expect(await bridge.invoke('projects:list-sources', { projectId })).toEqual([...prior, ...more])
})
