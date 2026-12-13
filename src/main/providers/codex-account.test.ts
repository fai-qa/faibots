import { describe, expect, it, vi } from 'vitest'
import { readCodexAccount, readCodexModelCatalog } from './codex-account'

describe('Codex account metadata', () => {
  it('reads the native subscription and multi-bucket quotas without an inference turn or exposing unrelated metadata', async () => {
    const request = vi.fn().mockResolvedValueOnce({ account: { type: 'chatgpt', email: 'reader@example.test', planType: 'pro', extra: 'private-fixture' } })
      .mockResolvedValueOnce({
        rateLimits: { primary: { usedPercent: 99 } },
        rateLimitsByLimitId: {
          codex: { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1800000000 }, secondary: { usedPercent: 0, windowDurationMins: 10080 } },
          fast: { limitName: 'Fast', secondary: { usedPercent: 100 } }
        }
      })
    const result = await readCodexAccount(request)
    expect(result).toMatchObject({ ok: true, billing: 'subscription', codexAccount: {
      email: 'reader@example.test', plan: 'pro', windows: [
        { bucket: 'codex', usedPercent: 20, minutes: 300, resetsAt: 1800000000 },
        { bucket: 'codex', usedPercent: 0, minutes: 10080 },
        { bucket: 'Fast', usedPercent: 100, kind: 'secondary' }
      ]
    } })
    expect(JSON.stringify(result)).not.toContain('private-fixture')
    expect(request.mock.calls).toEqual([['account/read', { refreshToken: false }], ['account/rateLimits/read']])
  })

  it('accepts legacy single-bucket replies and drops invalid percentages', async () => {
    const request = vi.fn().mockResolvedValueOnce({ account: { type: 'chatgpt' } }).mockResolvedValueOnce({
      rateLimits: { limitId: 'codex', primary: { usedPercent: -1 }, secondary: { usedPercent: 45, resetsAt: 'bad' } }
    })
    expect((await readCodexAccount(request)).codexAccount?.windows).toEqual([{ bucket: 'codex', bucketId: 'codex', kind: 'secondary', usedPercent: 45 }])
  })

  it('keeps the verified account when allowance is unavailable', async () => {
    const request = vi.fn().mockResolvedValueOnce({ account: { type: 'chatgpt' } }).mockRejectedValueOnce(new Error('offline'))
    expect(await readCodexAccount(request)).toMatchObject({ ok: true, billing: 'subscription', codexAccount: { allowanceUnavailable: true, windows: [] } })
  })

  it.each([
    [null, false, 'unknown'], [{ type: 'apiKey' }, true, 'api-key'], [{ type: 'amazonBedrock' }, false, 'unknown']
  ])('checks no subscription quotas for %j', async (account, ok, billing) => {
    const request = vi.fn().mockResolvedValueOnce({ account })
    expect(await readCodexAccount(request)).toMatchObject({ ok, billing })
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('uses selectable model ids, server order, pagination and a repeated-cursor guard', async () => {
    const request = vi.fn().mockResolvedValueOnce({ data: [
      { id: 'row-id', model: 'example-a', displayName: 'Example A' }, { model: 'internal', hidden: true }, { model: 'default' }
    ], nextCursor: 'page-2' }).mockResolvedValueOnce({ data: [{ model: 'example-a', displayName: 'Example A' }, { id: 'example-b' }], nextCursor: 'page-2' })
    expect((await readCodexModelCatalog(request)).map(({ id, label }) => [id, label])).toEqual([['example-a', 'Example A'], ['example-b', 'example-b']])
    expect(request.mock.calls).toEqual([
      ['model/list', { limit: 100, includeHidden: false }], ['model/list', { limit: 100, includeHidden: false, cursor: 'page-2' }]
    ])
  })
})
