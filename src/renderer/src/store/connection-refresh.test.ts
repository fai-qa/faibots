import { afterEach, expect, it, vi } from 'vitest'
import { refreshMcp } from './actions'
import { useData, type McpRow } from './data'
import { useUi } from './ui'
import { seedMockData } from '../lib/mock-seed'

const read = vi.hoisted(() => vi.fn())
vi.mock('../lib/bridge', () => ({ invoke: read, errorMessage: (err: Error) => err.message }))

afterEach(() => {
  useData.setState(useData.getInitialState())
  useUi.setState(useUi.getInitialState())
  vi.useRealTimers()
  read.mockReset()
})

it('never restores an outdated connection after a later refresh', async () => {
  let finish!: (rows: McpRow[]) => void
  const old = new Promise<McpRow[]>(resolve => { finish = resolve })
  read.mockReturnValueOnce(old).mockResolvedValueOnce([])
  const pending = refreshMcp()
  await refreshMcp()
  finish(seedMockData(1).mcp)
  await pending
  expect(useData.getState().mcp).toEqual([])
  expect(useData.getState().mcpStale).toBe(false)
})

it('flags a failed connection read until a retry succeeds', async () => {
  vi.useFakeTimers()
  read.mockRejectedValueOnce(new Error('Disconnected')).mockResolvedValueOnce([])
  await refreshMcp()
  expect(useData.getState().mcpStale).toBe(true)
  await refreshMcp()
  expect(useData.getState().mcpStale).toBe(false)
})
