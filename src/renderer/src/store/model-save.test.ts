import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '@shared/domain'
import { updateBot } from './actions'
import { setBots, useData } from './data'
import { useUi } from './ui'

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }))
vi.mock('../lib/bridge', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/bridge')>(), invoke
}))

const initial = { id: 'worker', name: 'Worker', model: { providerId: 'test', modelId: 'original' } } as Bot
const first = { ...initial, model: { ...initial.model, modelId: 'first' } }
const second = { ...initial, model: { ...initial.model, modelId: 'second' } }

function start(bot: Bot) {
  let resolve!: (bot: Bot) => void
  let reject!: (reason: Error) => void
  invoke.mockReturnValueOnce(new Promise<Bot>((ok, fail) => { resolve = ok; reject = fail }))
  const result = updateBot(bot.id, { model: bot.model })
  return { reply: { resolve, reject }, result }
}

beforeEach(() => {
  vi.useFakeTimers()
  invoke.mockReset()
  setBots([initial])
  useUi.setState({ toasts: [] })
})
afterEach(() => {
  setBots([])
  useUi.setState({ toasts: [] })
  vi.useRealTimers()
})

it('keeps the latest committed choice when an older validation fails afterward', async () => {
  const older = start(first)
  const newer = start(second)
  expect(useData.getState().botMap.get(initial.id)?.model).toEqual(initial.model)
  setBots([second]) // The main process pushes bots:changed before replying to a successful save.
  newer.reply.resolve(second)
  expect(await newer.result).toEqual(second)
  older.reply.reject(new Error('First catalog is unavailable.'))
  expect(await older.result).toEqual(second)
  expect(useData.getState().botMap.get(initial.id)).toEqual(second)
  expect(useUi.getState().toasts).toEqual([])
})

it('keeps the last saved model and reports only the newest failure when both saves fail', async () => {
  const older = start(first)
  const newer = start(second)
  newer.reply.reject(new Error('Latest model is unavailable.'))
  expect(await newer.result).toBeUndefined()
  older.reply.reject(new Error('Older validation failed.'))
  await older.result
  expect(useData.getState().botMap.get(initial.id)).toEqual(initial)
  expect(useUi.getState().toasts.map(toast => toast.message)).toEqual(["Couldn't save. Latest model is unavailable."])
})

it('does not overwrite a newer bot event with an older successful response or a superseded request from another window', async () => {
  const older = start(first)
  const newer = start(second)
  setBots([second])
  newer.reply.resolve(second)
  await newer.result
  older.reply.resolve(first)
  expect(await older.result).toEqual(second)
  expect(useData.getState().botMap.get(initial.id)).toEqual(second)

  const external = start(first)
  external.reply.reject(new Error("Error invoking remote method 'bots:update': Error: A newer model selection replaced this choice."))
  expect(await external.result).toEqual(second)
  expect(useData.getState().botMap.get(initial.id)).toEqual(second)
  expect(useUi.getState().toasts).toEqual([])
})
