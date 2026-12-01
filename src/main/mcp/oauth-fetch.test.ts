import { createServer, type Server } from 'node:http'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createOAuthFetch } from './oauth-fetch'

let server: Server | undefined
afterEach(async () => { if (server) { server.closeAllConnections(); await new Promise<void>((done) => server!.close(() => done())); server = undefined } })
async function fixture() {
  const hits: { path: string; body: string; authorization?: string }[] = []
  server = createServer(async (req, res) => {
    let body = ''
    for await (const chunk of req) body += String(chunk)
    hits.push({ path: req.url!, body, authorization: req.headers.authorization })
    if (req.url === '/redirect') { res.writeHead(307, { location: '/stolen' }); res.end(); return }
    res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' })
    res.end(gzipSync(JSON.stringify({ ok: true })))
  })
  await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('No fixture address')
  return { origin: `http://app.test:${address.port}`, hits }
}

describe('OAuth network transport', () => {
  it('uses a single socket-pinned DNS answer and supports token POST bodies, compression and abort signals', async () => {
    const f = await fixture()
    // A second lookup would change the destination. It must never happen for one request.
    const resolve = vi.fn(async () => ['127.0.0.1'])
    const send = createOAuthFetch({ resolve, allowLoopbackForTests: true })
    const response = await send(`${f.origin}/token`, { method: 'POST', body: new URLSearchParams({ code: 'fictional-code' }), headers: { authorization: 'Bearer fictional' } })
    expect(await response.json()).toEqual({ ok: true })
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(f.hits).toEqual([{ path: '/token', body: 'code=fictional-code', authorization: 'Bearer fictional' }])
    const controller = new AbortController(); controller.abort()
    await expect(send(`${f.origin}/token`, { signal: controller.signal })).rejects.toThrow()
    expect(f.hits).toHaveLength(1)
  })

  it('rejects a DNS answer containing a private address before opening any socket', async () => {
    const f = await fixture()
    const resolve = vi.fn(async () => ['93.184.216.34', '127.0.0.1'])
    const send = createOAuthFetch({ resolve })
    await expect(send(f.origin.replace('http:', 'https:') + '/token')).rejects.toThrow(/private network/)
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(f.hits).toEqual([])
    await expect(send('https://[::ffff:127.0.0.1]/token')).rejects.toThrow(/private network/)
  })

  it('never forwards tokens across even a same-origin redirect', async () => {
    const f = await fixture()
    const send = createOAuthFetch({ resolve: async () => ['127.0.0.1'], allowLoopbackForTests: true })
    await expect(send(`${f.origin}/redirect`, { method: 'POST', body: 'refresh_token=fictional' })).rejects.toThrow(/redirect/)
    expect(f.hits.map(({ path }) => path)).toEqual(['/redirect'])
  })
})
