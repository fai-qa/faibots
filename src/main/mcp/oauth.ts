// User-triggered MCP OAuth. Only the main process handles authorization codes and credentials.
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { isIP } from 'node:net'
import { auth, type OAuthClientProvider, type OAuthDiscoveryState } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { McpServerConfig } from '@shared/domain'
import type { ConnectorAuthStatus } from '@shared/connector-auth'
import type { SecretVault } from '../contracts'
import { isPrivateAddress } from '../tools/builtin/web-fetch'
import { createOAuthFetch } from './oauth-fetch'

interface AuthorizationRecord {
  url: string
  redirectUri: string
  client?: OAuthClientInformationMixed
  tokens?: OAuthTokens
  discovery?: OAuthDiscoveryState
}

interface Pending {
  generation: number
  listener: Server
  controller: AbortController
  timer: ReturnType<typeof setTimeout>
}

export interface ConnectorOAuthOptions {
  secrets: Pick<SecretVault, 'getConnectorAuth' | 'setConnectorAuth'>
  openExternal: (url: string) => Promise<void>
  changed: () => void
  authorized: (id: string) => Promise<void>
  /** Tests only: production never opts into plaintext loopback OAuth servers. */
  allowLoopbackForTests?: boolean
  timeoutMs?: number
}

const SIGN_IN = 'Sign in to this app to continue.'
const FAILED = 'Sign-in could not finish. Try again, or check that this app supports browser sign-in.'
const isLoopback = (host: string) => host === '127.0.0.1' || host === '[::1]' || host === '::1'

/** OAuth never accepts credential-bearing URLs or non-public HTTP endpoints in production. */
export function validateOAuthUrl(value: string | URL, allowLoopbackForTests = false): URL {
  let url: URL
  try { url = new URL(value) } catch { throw new Error('Enter a valid HTTPS app address.') }
  if (url.username || url.password || url.hash) throw new Error('App addresses cannot include credentials or fragments.')
  if (allowLoopbackForTests && url.protocol === 'http:' && isLoopback(url.hostname)) return url
  if (url.protocol !== 'https:') throw new Error('Browser sign-in requires a public HTTPS app address.')
  const host = url.hostname.toLowerCase()
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || !host.includes('.') || isIP(host.replace(/^\[|\]$/g, '')) && isPrivateAddress(host.replace(/^\[|\]$/g, ''))) {
    throw new Error('Browser sign-in requires a public HTTPS app address.')
  }
  return url
}

export function createConnectorOAuth(options: ConnectorOAuthOptions) {
  let closed = false
  const pending = new Map<string, Pending>()
  const errors = new Map<string, string>()
  const generations = new Map<string, number>()
  const credentialGenerations = new Map<string, number>()
  const generation = (id: string) => generations.get(id) ?? 0
  const credentialGeneration = (id: string) => credentialGenerations.get(id) ?? 0
  const available = (server: McpServerConfig) => server.transport === 'http' && server.authMode === 'oauth'
  const endpoint = (server: McpServerConfig) => validateOAuthUrl(server.url ?? '', options.allowLoopbackForTests).href
  const load = (server: McpServerConfig): AuthorizationRecord | undefined => {
    const value = options.secrets.getConnectorAuth?.(server.id)
    if (!value) return
    const data = JSON.parse(value) as AuthorizationRecord
    return data.url === endpoint(server) ? data : undefined
  }
  const persist = (server: McpServerConfig, record: AuthorizationRecord) => {
    // The provider checks its attempt or credential generation immediately before this synchronous save.
    if (closed) throw new Error('Sign-in was cancelled.')
    if (!options.secrets.setConnectorAuth) throw new Error('Secure app sign-in is unavailable.')
    options.secrets.setConnectorAuth(server.id, JSON.stringify(record))
  }
  const status = (server: McpServerConfig): ConnectorAuthStatus => {
    const canSignIn = available(server)
    if (!canSignIn) return { state: 'not-connected', canSignIn }
    if (pending.has(server.id)) return { state: 'connecting', canSignIn, message: 'Finish signing in in your browser.' }
    if (errors.has(server.id)) return { state: 'error', canSignIn, message: errors.get(server.id) }
    try {
      return load(server)?.tokens?.access_token
        ? { state: 'signed-in', canSignIn, message: 'Signed in. Connection status shows whether tools are available.' }
        : { state: 'not-connected', canSignIn, message: SIGN_IN }
    } catch { return { state: 'error', canSignIn, message: 'Saved sign-in could not be read. Reconnect this app.' } }
  }
  const cancel = (id: string) => {
    generations.set(id, generation(id) + 1)
    const current = pending.get(id)
    if (current) {
      clearTimeout(current.timer)
      current.controller.abort()
      current.listener.closeAllConnections()
      current.listener.close()
      pending.delete(id)
    }
    errors.delete(id)
    options.changed()
  }
  const forget = (id: string) => {
    credentialGenerations.set(id, credentialGeneration(id) + 1)
    cancel(id)
    options.secrets.setConnectorAuth?.(id, null)
    options.changed()
  }
  const pinnedFetch = createOAuthFetch({ allowLoopbackForTests: options.allowLoopbackForTests })
  const safeFetch = (signal?: AbortSignal): typeof fetch => async (input, init) => {
    validateOAuthUrl(input instanceof Request ? input.url : String(input), options.allowLoopbackForTests)
    // Do not follow redirects carrying OAuth codes, refresh tokens or client credentials.
    const signals = [AbortSignal.timeout(signal ? 20_000 : 10 * 60_000), ...(signal ? [signal] : []), ...(input instanceof Request ? [input.signal] : []), ...(init?.signal ? [init.signal] : [])]
    return pinnedFetch(input, { ...init, redirect: 'error', signal: AbortSignal.any(signals) })
  }
  const provider = (server: McpServerConfig, interactive?: {
    record: AuthorizationRecord; state: string; expected: number; controller: AbortController
  }): OAuthClientProvider => {
    const expected = interactive?.expected ?? credentialGeneration(server.id)
    let record = interactive?.record ?? load(server)
    if (!record) throw new Error(SIGN_IN)
    let verifier = ''
    const assertCurrent = () => {
      const current = interactive ? generation(server.id) : credentialGeneration(server.id)
      if (closed || current !== expected || interactive?.controller.signal.aborted) throw new Error('Sign-in was cancelled.')
    }
    return {
      redirectUrl: record.redirectUri,
      clientMetadata: {
        client_name: 'faibots', redirect_uris: [record.redirectUri],
        grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none',
        ...(new URL(endpoint(server)).origin === 'https://connect.composio.dev' && { scope: 'openid profile email offline_access' })
      },
      discoveryState: () => { assertCurrent(); return record?.discovery },
      saveDiscoveryState: (discovery) => {
        assertCurrent()
        const metadata = discovery.authorizationServerMetadata
        const issuer = validateOAuthUrl(discovery.authorizationServerUrl, options.allowLoopbackForTests)
        if (metadata?.issuer && metadata.issuer !== issuer.href.replace(/\/$/, '') && metadata.issuer !== issuer.href) throw new Error('Invalid app sign-in issuer.')
        for (const target of [metadata?.authorization_endpoint, metadata?.token_endpoint, metadata?.registration_endpoint]) {
          if (target) validateOAuthUrl(target, options.allowLoopbackForTests)
        }
        record!.discovery = discovery
      },
      state: () => interactive?.state ?? '',
      clientInformation: () => { assertCurrent(); return record?.client },
      saveClientInformation: (client) => { assertCurrent(); record!.client = client; if (!interactive) persist(server, record!) },
      tokens: () => { assertCurrent(); return record?.tokens },
      saveTokens: (tokens) => {
        assertCurrent()
        const next = { ...record!, tokens }
        persist(server, next)
        record = next
        // A cancelled/failed reauthorization keeps the existing connection usable. Only a
        // successful account replacement invalidates old transports and in-flight refresh saves.
        if (interactive) credentialGenerations.set(server.id, credentialGeneration(server.id) + 1)
        errors.delete(server.id)
        options.changed()
      },
      redirectToAuthorization: async (url) => {
        assertCurrent()
        if (!interactive) { errors.set(server.id, SIGN_IN); options.changed(); throw new Error(SIGN_IN) }
        validateOAuthUrl(url, options.allowLoopbackForTests)
        await options.openExternal(url.href)
      },
      saveCodeVerifier: (value) => { assertCurrent(); verifier = value },
      codeVerifier: () => { assertCurrent(); if (!verifier) throw new Error('Sign-in session expired.'); return verifier },
      invalidateCredentials: (scope) => {
        assertCurrent()
        if (scope === 'all' || scope === 'tokens') record!.tokens = undefined
        if (scope === 'all' || scope === 'client') record!.client = undefined
        if (scope === 'all' || scope === 'verifier') verifier = ''
        if (scope === 'all' || scope === 'discovery') record!.discovery = undefined
        if (!interactive) persist(server, record!)
      }
    }
  }
  const authorize = async (server: McpServerConfig): Promise<ConnectorAuthStatus> => {
    if (closed) throw new Error('App sign-in is unavailable while faibots is closing.')
    if (!available(server)) throw new Error('This app is not configured for browser sign-in.')
    const serverUrl = endpoint(server)
    cancel(server.id)
    const expected = generation(server.id)
    const controller = new AbortController()
    const state = randomBytes(32).toString('hex')
    const callbackPath = `/oauth/callback/${randomBytes(16).toString('hex')}`
    let callback: (code: string) => Promise<void>
    let accepting = true
    let redirectUri = ''
    const listener = createServer((req, res) => {
      res.setHeader('Content-Type', 'text/plain; charset=utf-8')
      res.setHeader('Cache-Control', 'no-store')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      const reply = (code: number, message: string) => { res.statusCode = code; res.end(message) }
      if (!accepting || req.method !== 'GET' || req.socket.remoteAddress !== '127.0.0.1') return reply(400, 'Invalid sign-in response.')
      let returned: URL
      try { returned = new URL(req.url ?? '', redirectUri) } catch { return reply(400, 'Invalid sign-in response.') }
      const expectedUrl = new URL(redirectUri)
      const received = returned.searchParams.get('state') ?? ''
      if (req.headers.host !== expectedUrl.host || returned.origin !== expectedUrl.origin || returned.pathname !== callbackPath || returned.searchParams.getAll('state').length !== 1 || !/^[a-f0-9]{64}$/.test(received) || !timingSafeEqual(Buffer.from(received), Buffer.from(state))) return reply(400, 'Invalid sign-in response.')
      if (returned.searchParams.has('error')) {
        accepting = false
        reply(200, 'Sign-in was not completed. You can return to faibots.')
        cancel(server.id)
        return
      }
      const code = returned.searchParams.get('code')
      if (!code || code.length > 4096 || returned.searchParams.getAll('code').length !== 1) return reply(400, 'Invalid sign-in response.')
      accepting = false
      // Complete the response before closing the callback listener or exchanging tokens.
      reply(200, 'Finishing sign-in. Return to faibots to check the connection.')
      void callback(code)
    })
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject)
      listener.listen(0, '127.0.0.1', () => { listener.off('error', reject); resolve() })
    })
    // Cancel/disconnect can occur while listen() is binding, before pending owns this listener.
    if (closed || generation(server.id) !== expected) {
      listener.closeAllConnections()
      listener.close()
      return status(server)
    }
    const address = listener.address()
    if (!address || typeof address === 'string') { listener.close(); throw new Error(FAILED) }
    redirectUri = `http://127.0.0.1:${address.port}${callbackPath}`
    const record: AuthorizationRecord = { url: serverUrl, redirectUri }
    const oauthProvider = provider(server, { record, state, expected, controller })
    const finish = (error?: string) => {
      const current = pending.get(server.id)
      if (current?.generation !== expected) return
      clearTimeout(current.timer)
      current.listener.closeAllConnections()
      current.listener.close()
      pending.delete(server.id)
      if (error) errors.set(server.id, error)
      else errors.delete(server.id)
      options.changed()
    }
    callback = async (code) => {
      try {
        const result = await auth(oauthProvider, { serverUrl, authorizationCode: code, fetchFn: safeFetch(controller.signal) })
        if (result !== 'AUTHORIZED' || controller.signal.aborted || generation(server.id) !== expected) throw new Error(FAILED)
        finish()
        await options.authorized(server.id)
      } catch {
        if (!controller.signal.aborted && generation(server.id) === expected) finish(FAILED)
      }
    }
    const timer = setTimeout(() => {
      if (generation(server.id) !== expected) return
      cancel(server.id)
      errors.set(server.id, 'Sign-in timed out. Choose Sign in to try again.')
      options.changed()
    }, options.timeoutMs ?? 5 * 60_000)
    timer.unref?.()
    pending.set(server.id, { generation: expected, listener, controller, timer })
    options.changed()
    try {
      const result = await auth(oauthProvider, { serverUrl, fetchFn: safeFetch(controller.signal) })
      if (result === 'AUTHORIZED') { finish(); await options.authorized(server.id) }
    } catch {
      if (!controller.signal.aborted && generation(server.id) === expected) finish(FAILED)
    }
    return status(server)
  }
  return {
    status, authorize, cancel, forget, provider, fetch: safeFetch(),
    shutdown: () => { closed = true; for (const id of [...generations.keys()]) cancel(id) }
  }
}
