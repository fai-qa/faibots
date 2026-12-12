import { fork } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { build } from 'vite'
import { openStore } from '../src/main/store'

const root = mkdtempSync(join(tmpdir(), 'faibots-action-tests-'))
const bundle = join(root, 'worker.mjs')
beforeAll(async () => {
  await build({ configFile: false, logLevel: 'silent', resolve: { alias: { '@shared': resolve('src/shared') } },
    ssr: { noExternal: true }, build: { ssr: resolve('tests/fixtures/action-worker.ts'), target: 'node24',
      outDir: root, emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'worker.mjs' } } } })
}, 30_000)
afterAll(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }))

// The deadline covers both the IPC reply and shutdown. A stuck worker that
// already sent its result must fail the test and release its SQLite handles.
const WORKER_TIMEOUT = 15_000
async function child(dir: string, mode: string, supported: boolean, terminate: boolean): Promise<unknown> {
  const p = fork(bundle, [dir, mode, supported ? 'yes' : 'no'], {
    stdio: ['ignore', 'ignore', 'pipe', 'ipc'], timeout: WORKER_TIMEOUT, killSignal: 'SIGKILL'
  })
  let stderr = ''
  p.stderr?.on('data', (data) => { stderr = (stderr + String(data)).slice(-2000) })
  let message: unknown
  let interrupted = false
  p.once('message', (value) => {
    message = value
    if (terminate && !p.killed) interrupted = p.kill('SIGKILL')
  })
  const [code, signal] = await once(p, 'close')
  const detail = `${mode} worker closed (${signal ?? code}, limit ${WORKER_TIMEOUT}ms): ${stderr}`
  expect(message, detail).toBeDefined()
  if (terminate) {
    expect(message, detail).toEqual({ ready: true })
    expect(interrupted, detail).toBe(true)
    expect(code, detail).not.toBe(0)
  } else expect(code, detail).toBe(0)
  return message
}
const effects = (dir: string) => existsSync(join(dir, 'effects.jsonl')) ?
  readFileSync(join(dir, 'effects.jsonl'), 'utf8').trim().split('\n').filter(Boolean) : []
const record = (dir: string) => { const store = openStore(join(dir, 'test.db'), { homeDir: dir });
  try { return store.actions.get('stable-action')! } finally { store.close() } }

// The longest case starts three consecutive processes.
describe('process crash and restart', { timeout: 3 * WORKER_TIMEOUT + 5000 }, () => {
  it('before dispatch: retains intent, has zero effects, and safely dispatches once on retry', async () => {
    const dir = mkdtempSync(join(root, 'before-'))
    await child(dir, 'before', false, true)
    expect(effects(dir)).toHaveLength(0)
    expect(record(dir)).toMatchObject({ id: 'stable-action', state: 'claimed', approvedDigest: undefined })
    expect(await child(dir, 'retry', false, false)).toMatchObject({ state: 'completed' })
    expect(effects(dir)).toHaveLength(1)
  })
  it('after external commit: unsupported retry is blocked across two fresh processes', async () => {
    const dir = mkdtempSync(join(root, 'unknown-'))
    await child(dir, 'after', false, true)
    expect(record(dir).state).toBe('dispatched')
    expect(effects(dir)).toHaveLength(1)
    expect(await child(dir, 'retry', false, false)).toMatchObject({ state: 'unknown', result: { isError: true } })
    expect(await child(dir, 'retry', false, false)).toMatchObject({ state: 'unknown', result: { isError: true } })
    expect(effects(dir)).toHaveLength(1)
  })
  it('recovers an original receipt by a supported provider idempotency key after termination', async () => {
    const dir = mkdtempSync(join(root, 'supported-'))
    await child(dir, 'after', true, true)
    expect(await child(dir, 'retry', true, false)).toMatchObject({ state: 'completed', result: { content: [{ text: 'original receipt' }] } })
    expect(effects(dir)).toHaveLength(1)
  })
  it('after local receipt: a fresh process replays the receipt without dispatch', async () => {
    const dir = mkdtempSync(join(root, 'receipt-'))
    await child(dir, 'receipt', false, true)
    expect(record(dir).state).toBe('completed')
    expect(await child(dir, 'retry', false, false)).toMatchObject({ state: 'completed', result: { content: [{ text: 'original receipt' }] } })
    expect(effects(dir)).toHaveLength(1)
  })
  it('two real worker processes cannot dispatch the same identity twice', async () => {
    const dir = mkdtempSync(join(root, 'concurrent-'))
    await child(dir, 'before', false, true)
    // Startup recovery has one owner; competing workers must not reset active claims.
    const store = openStore(join(dir, 'test.db'), { homeDir: dir })
    store.actions.recoverInterrupted(); store.close()
    const workers = await Promise.allSettled([child(dir, 'concurrent', false, false), child(dir, 'concurrent', false, false)])
    for (const worker of workers) if (worker.status === 'rejected') throw worker.reason
    expect(effects(dir)).toHaveLength(1)
  })
})
