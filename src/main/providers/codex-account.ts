import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { createInterface } from 'node:readline'
import type { ModelInfo } from '@shared/domain'
import type { ProviderTestResult } from '@shared/ipc'
import { codexModelPreferences } from './model-preferences'

type RecordValue = Record<string, unknown>
type Request = (method: string, params?: RecordValue) => Promise<unknown>
type Account = NonNullable<ProviderTestResult['codexAccount']>
const object = (value: unknown): RecordValue | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RecordValue : undefined
const label = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : undefined

/** A short-lived stdio connection. All callers below use metadata RPCs; none start an inference turn. */
export async function withCodexMetadata<T>(
  binary: string, env: Record<string, string>, timeoutMs: number, read: (request: Request) => Promise<T>
): Promise<T> {
  const child = spawn(binary, ['app-server', '--listen', 'stdio://', '-c', 'model_provider="openai"'], {
    env, cwd: tmpdir(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore']
  })
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity })
  let nextId = 0
  let failure: Error | undefined
  const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>()
  function fail() {
    failure = new Error('Codex account information is unavailable.')
    for (const call of pending.values()) call.reject(failure)
    pending.clear()
  }
  child.on('error', fail)
  child.stdin.on('error', fail)
  child.once('close', fail)
  lines.on('line', (line) => {
    let msg: RecordValue | undefined
    try { msg = object(JSON.parse(line)) } catch { return }
    if (!msg || typeof msg.id !== 'number') return
    const call = pending.get(msg.id)
    if (!call || !('result' in msg || 'error' in msg)) return
    pending.delete(msg.id)
    if ('error' in msg) call.reject(new Error('Codex could not complete the metadata request.'))
    else call.resolve(msg.result)
  })
  const timer = setTimeout(fail, timeoutMs)
  const request: Request = (method, params = {}) => new Promise((resolve, reject) => {
    if (failure) return reject(failure)
    const id = ++nextId
    pending.set(id, { resolve, reject })
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n')
  })
  try {
    await request('initialize', { clientInfo: { name: 'faibots', title: 'faibots', version: '1' }, capabilities: {} })
    child.stdin.write('{"method":"initialized"}\n')
    return await read(request)
  } finally {
    clearTimeout(timer)
    lines.close()
    child.stdin.end()
    child.kill()
  }
}

function quotaWindows(value: unknown): Account['windows'] {
  const result = object(value)
  const buckets = object(result?.rateLimitsByLimitId)
  const single = object(result?.rateLimits)
  const entries = buckets && Object.keys(buckets).length ? Object.entries(buckets) : single ? [['Codex', single] as const] : []
  const windows: Account['windows'] = []
  for (const [id, raw] of entries) {
    const bucket = object(raw)
    for (const kind of ['primary', 'secondary'] as const) {
      const window = object(bucket?.[kind])
      if (!window || typeof window.usedPercent !== 'number' || !Number.isFinite(window.usedPercent) || window.usedPercent < 0 || window.usedPercent > 100) continue
      const minutes = window.windowDurationMins
      const resetsAt = window.resetsAt
      windows.push({
        bucket: label(bucket?.limitName) ?? label(bucket?.limitId) ?? id,
        bucketId: label(bucket?.limitId) ?? id, kind, usedPercent: window.usedPercent,
        ...(typeof minutes === 'number' && Number.isSafeInteger(minutes) && minutes > 0 && { minutes }),
        ...(typeof resetsAt === 'number' && Number.isSafeInteger(resetsAt) && resetsAt > 0 && resetsAt < 8.64e12 && { resetsAt })
      })
    }
  }
  return windows
}

export async function readCodexAccount(request: Request): Promise<ProviderTestResult> {
  const result = object(await request('account/read', { refreshToken: false }))
  if (!result || !('account' in result)) throw new Error('Codex returned no account status.')
  if (result.account === null) return { ok: false, billing: 'unknown', message: 'Codex is signed out. Sign in with ChatGPT, then check your account again.' }
  const account = object(result.account)
  if (account?.type === 'apiKey') return { ok: true, billing: 'api-key', message: 'Codex is signed in with an API key. Usage is billed to the API account.' }
  if (account?.type !== 'chatgpt') return { ok: false, billing: 'unknown', message: 'This Codex account type could not be verified for the ChatGPT subscription route.' }
  const allowance = await request('account/rateLimits/read').then(
    limits => ({ windows: quotaWindows(limits) }),
    () => ({ windows: [], allowanceUnavailable: true as const })
  )
  return {
    ok: true, billing: 'subscription', message: 'Signed in with ChatGPT.',
    codexAccount: { email: label(account.email), plan: label(account.planType), checkedAt: Date.now(), ...allowance }
  }
}

export async function readCodexModelCatalog(request: Request): Promise<ModelInfo[]> {
  const models = new Map<string, ModelInfo>()
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = object(await request('model/list', { limit: 100, includeHidden: false, ...(cursor && { cursor }) }))
    if (!Array.isArray(page?.data)) throw new Error('Codex returned no model catalog.')
    for (const row of page.data) {
      const model = object(row)
      const id = label(model?.model) ?? label(model?.id)
      if (!id || id === 'default' || model?.hidden === true) continue
      const efforts = Array.isArray(model?.supportedReasoningEfforts)
        ? model.supportedReasoningEfforts.map(option => object(option)?.reasoningEffort)
        : []
      models.set(id, {
        id,
        label: label(model?.displayName) ?? id,
        supportsTools: true,
        ...codexModelPreferences(efforts, model?.serviceTiers)
      })
    }
    cursor = label(page.nextCursor)
    if (cursor && seen.has(cursor)) break
    if (cursor) seen.add(cursor)
  } while (cursor)
  return [...models.values()]
}
