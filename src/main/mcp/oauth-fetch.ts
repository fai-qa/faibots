import { lookup } from 'node:dns/promises'
import { request as httpRequest } from 'node:http'
import { request as httpsRequest } from 'node:https'
import { isIP, type LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib'
import { isPrivateAddress } from '../tools/builtin/web-fetch'

type Resolve = (host: string) => Promise<string[]>
const systemResolve: Resolve = async (host) => (await lookup(host, { all: true })).map(({ address }) => address)

/** Connects only to the DNS answer checked by the socket itself. Never follows redirects.
 * The caller validates HTTPS URLs; tests may use their own loopback listener. */
export function createOAuthFetch(options: { resolve?: Resolve; allowLoopbackForTests?: boolean } = {}): typeof fetch {
  const resolve = options.resolve ?? systemResolve
  const blocked = (ip: string) => isPrivateAddress(ip) && !(options.allowLoopbackForTests && (ip === '127.0.0.1' || ip === '::1'))
  return async (input, init) => {
    const request = new Request(input, init)
    const url = new URL(request.url)
    const host = url.hostname.replace(/^\[|\]$/g, '')
    if (url.protocol !== 'https:' && !(options.allowLoopbackForTests && url.protocol === 'http:')) throw new Error('App sign-in requires HTTPS.')
    if (isIP(host) && blocked(host)) throw new Error('App sign-in cannot use a private network address.')
    const body = request.body ? Buffer.from(await request.arrayBuffer()) : undefined
    if (body && body.length > 16 * 1024 * 1024) throw new Error('App request is too large.')
    const pinnedLookup: LookupFunction = (hostname, settings, callback) => {
      resolve(hostname).then((addresses) => {
        const address = addresses[0]
        if (!address || addresses.some(blocked)) return callback(Object.assign(new Error('App sign-in cannot use a private network address.'), { code: 'EBLOCKED' }), '', 4)
        const family = isIP(address)
        if (!family) return callback(Object.assign(new Error('Invalid app network address.'), { code: 'EBLOCKED' }), '', 4)
        if (settings.all) callback(null, [{ address, family }])
        else callback(null, address, family)
      }, (error: NodeJS.ErrnoException) => callback(error, '', 4))
    }
    return new Promise<Response>((done, fail) => {
      const send = url.protocol === 'https:' ? httpsRequest : httpRequest
      const req = send(url, {
        method: request.method, headers: { ...Object.fromEntries(request.headers), 'accept-encoding': 'gzip, deflate, br' },
        signal: request.signal, lookup: pinnedLookup, agent: false
      }, (res) => {
        const status = res.statusCode ?? 502
        if (status >= 300 && status < 400) { res.resume(); fail(new Error('App request redirects are not supported.')); return }
        const encoding = String(res.headers['content-encoding'] ?? '').toLowerCase()
        const decoded = encoding === 'gzip' ? res.pipe(createGunzip()) : encoding === 'deflate' ? res.pipe(createInflate()) : encoding === 'br' ? res.pipe(createBrotliDecompress()) : res
        // A broken socket must also fail a decompressed body, rather than hanging its reader.
        if (decoded !== res) res.on('error', (error) => decoded.destroy(error))
        const headers = new Headers()
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined || key === 'content-encoding' || key === 'content-length') continue
          headers.set(key, Array.isArray(value) ? value.join(', ') : value)
        }
        const noBody = request.method === 'HEAD' || status === 204 || status === 205
        if (noBody) res.resume()
        done(new Response(noBody ? null : Readable.toWeb(decoded) as ReadableStream<Uint8Array>, { status, headers }))
      })
      req.on('error', fail)
      req.end(body)
    })
  }
}
