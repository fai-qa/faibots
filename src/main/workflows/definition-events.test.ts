import { expect, it } from 'vitest'
import { EVENT_CHANNELS } from '@shared/ipc'
import { decodeWorkflow, encodeWorkflow } from '@shared/workflow-transfer'
import { createHarness } from '../agent/testing/fakes'
import { getWorkflowService } from './service'

it('invalidates the workflow list once per committed change, separately from run activity', async () => {
  const h = createHarness()
  const { store, mcp, bus } = h.services
  const service = getWorkflowService(store, h.runtime, mcp, bus)
  const events = () => bus.of('workflows:changed')
  try {
    expect(EVENT_CHANNELS).toContain('workflows:changed')
    const file = encodeWorkflow({ name: 'Imported', steps: [{ kind: 'review', id: 'check', name: 'Check' }] }, [])
    const draft = decodeWorkflow(file, [])
    expect(service.list()).toEqual([])
    expect(events()).toEqual([])
    const saved = service.save(draft)
    expect(events()).toEqual([{}])
    const edited = service.save({ ...saved, name: 'Updated' })
    const moved = service.organize({ id: edited.id, revision: edited.revision, action: 'move', folder: 'Team' })
    const paused = service.organize({ id: moved.id, revision: moved.revision, action: 'pause' })
    const resumed = service.organize({ id: paused.id, revision: paused.revision, action: 'resume' })
    const enabled = service.webhook.configure({ id: resumed.id, revision: resumed.revision, action: 'enable' })
    const rotated = service.webhook.configure({ id: resumed.id, revision: enabled.workflow.revision, action: 'rotate' })
    const { workflow } = service.webhook.configure({ id: resumed.id, revision: rotated.workflow.revision, action: 'disable' })
    expect(events()).toEqual(Array(8).fill({}))
    expect(bus.of('workflows:runs-changed')).toEqual([])
    expect(h.engine.turns).toEqual([])

    expect(() => service.save(saved)).toThrow(/changed/)
    expect(() => service.organize({ id: saved.id, revision: saved.revision, action: 'pause' })).toThrow(/changed/)
    expect(() => service.webhook.configure({ id: saved.id, revision: saved.revision, action: 'enable' })).toThrow(/changed/)
    expect(() => service.remove(saved.id, saved.revision)).toThrow(/changed/)
    const run = service.start(workflow.id, workflow.revision, '')
    await service.idle()
    service.cancel(run.id)
    expect(bus.of('workflows:runs-changed').length).toBeGreaterThan(0)
    expect(events()).toHaveLength(8)
    service.remove(workflow.id, workflow.revision)
    expect(service.list()).toEqual([])
    expect(events()).toEqual(Array(9).fill({}))
  } finally {
    await service.shutdown()
    await h.runtime.shutdown()
    h.cleanup()
  }
})
