import { fork, type ChildProcess } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { build } from 'vite'
import { openStore } from '../src/main/store'

const root = mkdtempSync(join(tmpdir(), 'faibots-budget-workers-'))
const workers = new Set<ChildProcess>()
// Process startup, two IPC phases and a durable database reopen exceed the unit-test
// default on loaded Windows runners. Each wait is also bounded below this outer budget.
const INTEGRATION_TIMEOUT_MS = 30_000
const WORKER_REPLY_TIMEOUT_MS = 10_000
const WORKER_STOP_TIMEOUT_MS = 5_000
beforeAll(async () => {
  await build({ configFile: false, logLevel: 'silent', resolve: { alias: { '@shared': resolve('src/shared') } },
    ssr: { noExternal: true }, build: { ssr: resolve('tests/fixtures/budget-worker.ts'), target: 'node24',
      outDir: root, emptyOutDir: false, rollupOptions: { output: { entryFileNames: 'worker.mjs' } } } })
}, 30_000)
afterAll(async () => {
  // Also runs after a failed test/build, so a worker cannot keep the disposable DB open.
  await Promise.all([...workers].map(terminate))
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}, 10_000)

function terminate(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) { workers.delete(child); return Promise.resolve() }
  return new Promise((resolve, reject) => {
    const cleanup = () => { clearTimeout(timer); child.off('exit', exited); child.off('error', failed) }
    const exited = () => { cleanup(); workers.delete(child); resolve() }
    const failed = (error: Error) => { cleanup(); reject(error) }
    const timer = setTimeout(() => failed(new Error('budget worker did not terminate within 5 seconds')), WORKER_STOP_TIMEOUT_MS)
    child.once('exit', exited); child.once('error', failed)
    try { child.kill('SIGKILL') } catch (error) { failed(error as Error) }
  })
}

function message(child: ChildProcess): Promise<Record<string, boolean>> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error('budget worker response timed out within 10 seconds')) }, WORKER_REPLY_TIMEOUT_MS)
    const receive = (m: unknown) => { cleanup(); resolve(m as Record<string, boolean>) }
    const exited = () => { cleanup(); reject(new Error(`budget worker exited before response (${child.exitCode ?? child.signalCode})`)) }
    const failed = (error: Error) => { cleanup(); reject(error) }
    const cleanup = () => { clearTimeout(timer); child.off('message', receive); child.off('exit', exited); child.off('error', failed) }
    child.once('message', receive); child.once('exit', exited); child.once('error', failed)
    if (child.exitCode !== null || child.signalCode !== null) exited()
  })
}
it('two processes race for one slot and termination cannot refund the winner', async () => {
  const path = join(root, 'test.db'); const store = openStore(path, { homeDir: root })
  let bot: ReturnType<typeof store.bots.create>
  try { bot = store.bots.create({ name: 'Budget', dailyRunLimit: 1 }) } finally { store.close() }
  const at = Date.now(), children: ChildProcess[] = []
  try {
    for (const i of [0, 1]) {
      const child = fork(join(root, 'worker.mjs'), [path, bot.id, `child-${i}`, String(at)],
        { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
      child.stderr?.resume() // Drain warnings; a full pipe must not stall the fixture.
      workers.add(child); children.push(child)
    }
    expect(await Promise.all(children.map(message))).toEqual([{ ready: true }, { ready: true }])
    const results = children.map((child) => { const answer = message(child); child.send('go'); return answer })
    expect((await Promise.all(results)).map((r) => r.admitted).sort()).toEqual([false, true])
  } finally {
    await Promise.all(children.map(terminate))
  }
  const reopened = openStore(path, { homeDir: root })
  try {
    expect(reopened.turns.automaticRunsSince(bot.id, 0)).toBe(1)
    expect(reopened.turns.reserveAutomatic({ id: 'after-crash', botId: bot.id, startedAt: at })).toBe(false)
  } finally { reopened.close() }
}, INTEGRATION_TIMEOUT_MS)
