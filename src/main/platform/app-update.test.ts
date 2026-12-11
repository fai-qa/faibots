import { describe, expect, it, vi } from 'vitest'
import { checkAppUpdate } from './app-update'

const published = { tag_name: 'v1.2.10', draft: false, prerelease: false, published_at: '2026-11-25T16:00:00Z' }
const fixture = (body: unknown) => vi.fn<typeof fetch>(async () => Response.json(body))

describe('manual stable update check', () => {
  it.each([
    ['1.2.9', 'v1.2.10', 'available', false],
    ['1.10.0', 'v1.2.99', 'ahead', false],
    ['1.0.0', 'v2.0.0', 'available', false],
    ['1.2.10+local.4', 'v1.2.10+published.9', 'current', false],
    ['1.2.10-rc.2', 'v1.2.10', 'available', true],
    ['2.0.0-alpha.1+build.3', 'v1.9.9', 'ahead', true],
    ['1.2.9007199254740992', 'v1.2.9007199254740993', 'available', false]
  ])('compares %s against %s', async (installed, tag, status, installedPrerelease) => {
    const read = fixture({ ...published, tag_name: tag, html_url: 'https://untrusted.invalid/' })
    expect(await checkAppUpdate(String(installed), read)).toEqual({
      installedVersion: installed, latestVersion: String(tag).slice(1), status, installedPrerelease
    })
    expect(read).toHaveBeenCalledExactlyOnceWith('https://api.github.com/repos/fai-qa/faibots/releases/latest',
      { signal: expect.any(AbortSignal), redirect: 'error', credentials: 'omit',
        headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'faibots-update-check' } })
  })

  it.each([{ draft: true }, { prerelease: true }, { tag_name: 'v1.3.0-rc.2' }, { tag_name: '1.02.3' },
    { tag_name: 'v1.3' }, { published_at: null }, { published_at: 'invalid' }])('rejects non-stable or malformed metadata %o', async patch => {
    expect(await checkAppUpdate('1.0.0', fixture({ ...published, ...patch }))).toEqual({ status: 'unavailable', reason: 'release-data' })
  })

  it.each(['1.2', '1.2.0-alpha.01', '1.2.0+', '01.2.0', ' v1.2.0'])('handles an unrecognized installed version %s without a request', async local => {
    const read = fixture(published)
    expect(await checkAppUpdate(local, read)).toEqual({ status: 'unavailable', reason: 'installed-version' })
    expect(read).not.toHaveBeenCalled()
  })

  it.each([[404,'no-release'],[429,'rate-limit'],[503,'service']])('handles HTTP %s', async (status, reason) => {
    const result = await checkAppUpdate('1.0.0', async () => new Response(null, { status: Number(status) }))
    expect(result).toEqual({ status: 'unavailable', reason })
  })

  it('handles GitHub limits, missing metadata, interrupted reads and oversized untrusted metadata', async () => {
    const run = (response: Response) => checkAppUpdate('1.0.0', async () => response)
    expect(await run(new Response(null,{status:403,headers:{'x-ratelimit-remaining':'0'}}))).toMatchObject({reason:'rate-limit'})
    expect(await run(new Response('not JSON'))).toMatchObject({reason:'release-data'})
    const cancelled = vi.fn()
    expect(await run(new Response(new ReadableStream({ cancel: cancelled }),{headers:{'content-length': '3000000'}}))).toMatchObject({reason:'release-data'})
    expect(cancelled).toHaveBeenCalledOnce()
    expect(await run(new Response(new Uint8Array(300000)))).toMatchObject({reason:'release-data'})
    expect(await run(new Response(new ReadableStream({ start: c => c.error(Error('disconnected')) })))).toMatchObject({reason:'network'})
    expect(await checkAppUpdate('1.0.0', async () => { throw Error('offline') })).toMatchObject({reason:'network'})
  })
})
