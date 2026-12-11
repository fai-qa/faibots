import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { McpServerStatus } from '@shared/domain'
import { openStore, type PlatformStore } from '../store'
import { fakeBus } from '../store/test-helpers'
import { createMcpHost, type PlatformMcpHost } from './host'

const privateDetail = 'private fixture text that must never appear in diagnostics'
let host: PlatformMcpHost
let store: PlatformStore
let directory: string
let observed: McpServerStatus[]
let closeRemote: (() => Promise<void>) | undefined

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'faibots-diagnostics-'))
  store = openStore(':memory:', { homeDir: directory })
  const bus = fakeBus()
  observed = []
  vi.spyOn(bus, 'emit').mockImplementation((channel) => {
    const status = channel === 'mcp:changed' && host.list()[0]?.status
    if (status) observed.push(status)
  })
  host = createMcpHost({ db: store.db, store, bus, homeDir: directory })
})

afterEach(async () => {
  await host.shutdown()
  await closeRemote?.()
  closeRemote = undefined
  store.close()
  rmSync(directory, { recursive: true, force: true })
  vi.unstubAllEnvs()
})

async function endpoint() {
  let rejection = 0
  let rejectList = false
  let holdList = false
  let releaseList = () => {}
  let listRequests = 0
  const server = createServer(async (req, res) => {
    const finish = (status: number, body?: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(body === undefined ? undefined : JSON.stringify(body))
    }
    if (req.method !== 'POST') return finish(405)
    let request = ''
    for await (const chunk of req) request += chunk
    const { method, id, params } = JSON.parse(request)
    if (rejection) return finish(rejection, { message: privateDetail })
    if (method === 'notifications/initialized') return finish(202)
    if (method === 'initialize') return finish(200, { jsonrpc: '2.0', id, result: {
      protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' }
    } })
    if (method === 'tools/list') {
      listRequests++
      if (holdList) await new Promise<void>(resolve => { releaseList = resolve })
      const payload = rejectList ? { error: { code: -32603, message: privateDetail } }
        : { result: { tools: [{ name: 'lookup', inputSchema: { type: 'object' } }] } }
      return finish(200, { jsonrpc: '2.0', id, ...payload })
    }
    finish(404)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing fixture port')
  closeRemote = async () => {
    releaseList()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
  }
  return {
    url: 'http://127.0.0.1:' + address.port + '/mcp',
    rejectHttp: (status: number) => { rejection = status },
    rejectDiscovery: () => { rejectList = true },
    delayDiscovery: () => { holdList = true },
    resumeDiscovery: () => { holdList = false; releaseList() },
    listRequests: () => listRequests
  }
}

function saveHttp(url: string, headers?: Record<string, string>) {
  return host.save({ name: 'Test service', url, headers, transport: 'http', enabled: true, disabledTools: [], customInstructions: '' })
}

it.each([401, 403])('identifies HTTP %i without sharing the server response or URL', async status => {
  const service = await endpoint()
  service.rejectHttp(status)
  const server = saveHttp(service.url)
  expect(await host.restart(server.id)).toMatchObject({ state: 'error', stage: 'authentication', message: expect.stringContaining(String(status)) })
  await expect(host.tools(server.id)).rejects.toThrow(String(status))
  expect(JSON.stringify(observed)).not.toContain(privateDetail)
  expect(JSON.stringify(observed)).not.toContain(service.url)
  expect(service.listRequests()).toBe(0)
})

it('publishes actual stages, retains successful discovery after failure and clears it on a destination change', async () => {
  const service = await endpoint()
  const server = saveHttp(service.url)
  const result = await host.restart(server.id)
  const history = result.lastDiscovery
  expect(history).toEqual({ at: expect.any(Number), toolCount: 1 })
  expect(observed).toEqual(expect.arrayContaining([
    expect.objectContaining({ state: 'starting', stage: 'connect' }),
    expect.objectContaining({ state: 'starting', stage: 'discovery' })
  ]))
  service.rejectDiscovery()
  const failure = await host.restart(server.id)
  expect(failure).toMatchObject({ state: 'error', stage: 'discovery', failedAt: expect.any(Number), lastDiscovery: history })
  expect(host.list()[0]?.status).toEqual(failure)
  expect(JSON.stringify(observed)).not.toContain(privateDetail)
  expect(await host.allTools()).toEqual([])
  host.save({ ...server, customInstructions: 'Ask before changes.' })
  expect(host.list()[0]?.status.lastDiscovery).toEqual(history)
  host.save({ ...server, url: service.url + '/other' })
  expect(host.list()[0]?.status).toEqual({ state: 'stopped' })
})

it('prevents a pending discovery from restoring readiness after a user disables the connection', async () => {
  const service = await endpoint()
  const server = saveHttp(service.url)
  service.delayDiscovery()
  const attempting = host.restart(server.id)
  await vi.waitFor(() => expect(service.listRequests()).toBe(1))
  expect(host.list()[0]?.status).toMatchObject({ state: 'starting', stage: 'discovery' })
  host.save({ ...server, enabled: false })
  service.resumeDiscovery()
  await attempting
  expect(host.list()[0]?.status).toEqual({ state: 'stopped' })
  expect(await host.allTools()).toEqual([])
})

it('distinguishes a missing local credential from service authentication rejection', async () => {
  vi.stubEnv('FAIBOTS_DIAGNOSTIC_TOKEN', undefined)
  const server = saveHttp('http://127.0.0.1:1/', { Authorization: 'Bearer ${FAIBOTS_DIAGNOSTIC_TOKEN}' })
  expect(await host.restart(server.id)).toMatchObject({
    state: 'error', stage: 'configuration', message: expect.stringMatching(/access token is missing/i)
  })
})

it('keeps arbitrary local stderr and the launch command out of errors and emitted statuses', async () => {
  const server = host.save({
    name: 'Local fixture', transport: 'stdio', command: process.execPath,
    args: ['-e', 'process.stderr.write(' + JSON.stringify(privateDetail) + '); process.exit(1)'],
    enabled: true, disabledTools: [], customInstructions: ''
  })
  const status = await host.restart(server.id)
  expect(status).toMatchObject({ state: 'error', stage: 'connect', message: expect.stringMatching(/check the command/i) })
  expect(JSON.stringify(observed)).not.toContain(privateDetail)
  expect(JSON.stringify(observed)).not.toContain(process.execPath)
})

it('retains the last good discovery and discards stderr when an established local process exits', async () => {
  const stopFile = join(directory, 'stop-fixture')
  const program = `
    require('node:readline').createInterface({input: process.stdin}).on('line', line => {
      const {id, method, params} = JSON.parse(line)
      if (id === undefined) return
      const result = method === 'initialize'
        ? {protocolVersion: params.protocolVersion, capabilities: {tools: {}}, serverInfo: {name: 'fixture', version: '1'}}
        : {tools: []}
      process.stdout.write(JSON.stringify({jsonrpc: '2.0', id, result}) + '\\n')
    })
    setInterval(() => {
      if (require('node:fs').existsSync(process.argv[1])) process.stderr.write(process.argv[2] + '\\n', () => process.exit(1))
    }, 10)`
  const server = host.save({
    name: 'Exiting fixture', transport: 'stdio', command: process.execPath,
    args: ['-e', program, stopFile, privateDetail], enabled: true, disabledTools: [], customInstructions: ''
  })
  const ready = await host.restart(server.id)
  expect(ready).toMatchObject({ state: 'ready', lastDiscovery: { at: expect.any(Number), toolCount: 0 } })
  writeFileSync(stopFile, 'stop')
  await vi.waitFor(() => expect(host.list()[0]?.status).toMatchObject({
    state: 'error', stage: 'disconnected', lastDiscovery: ready.lastDiscovery
  }))
  expect(JSON.stringify(observed)).not.toContain(privateDetail)
})
