import { createServer } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { createNativeEngine } from '../agent/native-engine'
import { createHarness } from '../agent/testing/fakes'
import { readCodexModelCatalog } from './codex-account'
import { claudeCodeModelList } from './models'
import { checkModelPreferences, codexSpeedConfig, ModelCatalogUnavailable, selectedModelRoute } from './model-preferences'

it('lists only selectable, advertised controls for each subscription model', async () => {
  const codex = await readCodexModelCatalog(async () => ({ data: [
    { model: 'first', supportedReasoningEfforts: [{ reasoningEffort: 'high' }, { reasoningEffort: 'low' }, { reasoningEffort: 'unknown' }],
      serviceTiers: [{ id: 'priority' }, { id: 'ultrafast' }, { id: 'other' }] },
    { model: 'second', serviceTiers: [] }
  ] }))
  expect(codex[0]).toMatchObject({ effortLevels: ['low', 'high'], speedTiers: ['fast', 'ultrafast'] })
  expect(codex[1]).toEqual({ id: 'second', label: 'second', supportsTools: true })
  expect(codexSpeedConfig('ultrafast')).toEqual(['service_tier="ultrafast"'])
  expect(codexSpeedConfig(undefined)).toEqual([])
  const claude = claudeCodeModelList([
    { value: 'opus', displayName: 'Opus', supportedEffortLevels: ['low', 'max'], supportsFastMode: true },
    { value: 'quick', displayName: 'Quick', supportsEffort: false, supportsFastMode: false }
  ])
  expect(claude[1]).toMatchObject({ effortLevels: ['low', 'max'], speedTiers: ['fast'] })
  expect(claude[2]).toEqual({ id: 'quick', label: 'Quick', supportsTools: true })
})

it('reopens the saved route and sends its model and effort through the native Anthropic adapter', async () => {
  const home = mkdtempSync(join(tmpdir(), 'faibots-model-prefs-'))
  let catalogDown = false
  let catalogReads = 0
  const requests: Array<{ model: string; output_config: { effort: string }; speed?: string }> = []
  const server = createServer(async (req, res) => {
    if (req.url?.startsWith('/v1/models')) {
      catalogReads++
      if (catalogDown) {
        res.writeHead(503, { 'content-type': 'application/json', 'x-should-retry': 'false' })
          .end(JSON.stringify({ type: 'error', error: { type: 'overloaded_error', message: 'Catalog unavailable' } }))
        return
      }
      const data = [{
        id: 'fixture-reviewer', display_name: 'Reviewer', max_tokens: 2048,
        capabilities: { effort: { supported: true, low: { supported: true }, high: { supported: true } } }
      }]
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ data, has_more: false }))
      return
    }
    if (req.url !== '/v1/messages' || req.method !== 'POST') {
      res.writeHead(404).end()
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.from(chunk))
    requests.push(JSON.parse(Buffer.concat(chunks).toString()))
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (event: { type: string } & Record<string, unknown>) =>
      res.write('event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n')
    send({ type: 'message_start', message: { id: 'msg_fixture', role: 'assistant', type: 'message', model: 'fixture-reviewer',
      content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 5, output_tokens: 0 } } })
    send({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } })
    send({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Delivery review saved.' } })
    send({ type: 'content_block_stop', index: 0 })
    send({ type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 3 } })
    send({ type: 'message_stop' })
    res.end()
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No loopback address')
  const open = () => createHarness({
    diskProfile: home,
    engines: (services, providers) => ({ native: createNativeEngine({ store: services.store, providers, attachments: services.attachments }) })
  })
  let h = open()
  try {
    const provider = h.providers.save({
      kind: 'anthropic', label: 'Fixture', enabled: true, defaultModelId: '',
      baseUrl: 'http://127.0.0.1:' + address.port, apiKey: 'local-fixture-only'
    })
    const model = { providerId: provider.id, modelId: 'fixture-reviewer', effort: 'low' as const }
    const chosen = await selectedModelRoute(model, provider, h.providers.models)
    expect(chosen).toEqual({ ...model, preferencesVersion: 1,
      preferencesContext: { modelId: 'fixture-reviewer', providerUpdatedAt: provider.updatedAt } })
    await expect(checkModelPreferences({ ...model, speed: 'fast' }, provider, h.providers.models)).rejects.toThrow('speed')
    const bot = h.bot('Reviewer', { model: chosen })
    const chat = h.runtime.openDm(bot.id)
    await h.runtime.shutdown()
    h.cleanup()
    h = open()
    h.services.secrets.setProviderKey(provider.id, 'local-fixture-only')
    expect(h.services.store.bots.get(bot.id)?.model).toEqual(chosen)
    // Cold start: a best-effort metadata read fails while message generation still works.
    catalogDown = true
    expect(await h.providers.modelInfo(provider.id, model.modelId)).toBeUndefined()
    await expect(selectedModelRoute(chosen, provider, h.providers.models)).rejects.toBeInstanceOf(ModelCatalogUnavailable)
    const beforeTurn = catalogReads
    await h.send(chat.id, 'Review the deliveries.')
    expect(catalogReads).toBe(beforeTurn)
    catalogDown = false
    await h.providers.models(provider.id)
    expect(h.transcript(chat.id)).toContain('reviewer: Delivery review saved.')
    expect(requests).toHaveLength(1)
    expect(requests[0]).toMatchObject({ model: 'fixture-reviewer', output_config: { effort: 'low' } })
    expect(requests[0]).not.toHaveProperty('speed')
    h.services.store.bots.update(bot.id, { model: { ...model, speed: 'fast' } })
    await h.send(chat.id, 'Check the unavailable preference.')
    expect(requests).toHaveLength(1)
    // A pre-1.2 explicit alias can be absent from the catalog. Its prior adapter behavior survives.
    const legacy = { providerId: provider.id, modelId: 'claude-opus-4-6', effort: 'max' as const }
    h.services.store.bots.update(bot.id, { model: legacy })
    await h.send(chat.id, 'Review with the saved alias.')
    expect(requests).toHaveLength(2)
    expect(requests[1]).toMatchObject({ model: 'claude-opus-4-6', output_config: { effort: 'max' } })
    expect(h.services.store.bots.get(bot.id)?.model).toEqual(legacy)
    await expect(selectedModelRoute(legacy, provider, h.providers.models)).rejects.toThrow('reasoning effort')
    expect(await selectedModelRoute({ ...model, effort: undefined, preferencesVersion: 1 }, provider, h.providers.models))
      .toEqual({ providerId: provider.id, modelId: model.modelId })
  } finally {
    await h.runtime.shutdown()
    h.cleanup()
    server.closeAllConnections()
    await new Promise<void>(resolve => server.close(() => resolve()))
    rmSync(home, { recursive: true, force: true, maxRetries: 3 })
  }
})

it('only falls back for confirmed turns on the same model and connection, and never for a successful empty list', async () => {
  const h = createHarness()
  try {
    const provider = h.providers.save({ kind: 'codex', label: 'Fixture', enabled: true, defaultModelId: 'one' })
    const confirmed = await selectedModelRoute({ providerId: provider.id, modelId: '', speed: 'fast' }, provider,
      async () => [{ id: 'one', label: 'One', supportsTools: true, speedTiers: ['fast'] }])
    const unavailable = async (): Promise<never> => { throw new ModelCatalogUnavailable('Catalog offline') }
    await expect(checkModelPreferences(confirmed, provider, unavailable, 'turn')).resolves.toBeUndefined()
    for (const changed of [{ ...provider, defaultModelId: 'two' }, { ...provider, updatedAt: provider.updatedAt + 1 }]) {
      await expect(checkModelPreferences(confirmed, changed, unavailable, 'turn')).rejects.toThrow('Catalog offline')
    }
    await expect(checkModelPreferences({ ...confirmed, preferencesVersion: undefined }, provider, unavailable, 'turn')).rejects.toThrow('Catalog offline')
    await expect(checkModelPreferences(confirmed, provider, async () => [], 'turn')).rejects.toThrow('speed')
    await expect(selectedModelRoute(confirmed, provider, unavailable)).rejects.toThrow('Catalog offline')
  } finally {
    await h.runtime.shutdown()
    h.cleanup()
  }
})
