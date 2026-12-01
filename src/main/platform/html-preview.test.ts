import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BrowserWindow } from 'electron'
import { MAX_HTML_PREVIEW_BYTES } from '@shared/html-preview'

const native = vi.hoisted(() => ({ register: vi.fn(), handle: vi.fn() }))
vi.mock('electron', () => ({ protocol: { registerSchemesAsPrivileged: native.register, handle: native.handle } }))
import { HtmlPreviewStore, htmlPreviews, HTML_PREVIEW_CSP, installHtmlPreviewProtocol,
  installHtmlPreviewWindow, registerHtmlPreviewScheme } from './html-preview'

describe('ephemeral HTML document boundary', () => {
  it('preserves the exact source and only accepts bounded text', () => {
    const store = new HtmlPreviewStore()
    const html = '<!doctype html><style>p{color:red}</style><p>مرحبا</p>'
    const { url } = store.open(1, { html })
    expect(store.read(url)).toBe(html)
    expect(store.read(url + '#section')).toBe(html)
    expect(store.read(url + '?different=1')).toBeUndefined()
    for (const input of [undefined, null, 'html', {}, { html: 1 }, { html: '  ' }]) {
      expect(() => store.open(1, input)).toThrow()
    }
    expect(() => store.open(1, { html: 'é'.repeat(MAX_HTML_PREVIEW_BYTES / 2 + 1) })).toThrow(/1 MiB/)
    expect(() => store.open(1, { html: 'a'.repeat(MAX_HTML_PREVIEW_BYTES) })).not.toThrow()
  })

  it('keeps owner revocation separate and never treats another route as a file path', () => {
    const store = new HtmlPreviewStore()
    const a = store.open(11, { html: '<p>one</p>' }).url
    const b = store.open(22, { html: '<p>two</p>' }).url
    expect(a).not.toBe(b)
    store.close(22, { url: a })
    expect(store.read(a)).toBe('<p>one</p>')
    expect(store.owns(22, a)).toBe(false)
    expect(store.read('file:///private.html')).toBeUndefined()
    expect(store.read('faibots-preview://document/../../private.html')).toBeUndefined()
    store.closeOwner(11)
    expect(store.read(a)).toBeUndefined()
    expect(store.read(b)).toBe('<p>two</p>')
    store.close(22, { url: b + '#heading' })
    expect(store.read(b)).toBeUndefined()
  })

  it('bounds retained documents per owner and expires idle documents', () => {
    let now = 1_000
    const store = new HtmlPreviewStore(() => now)
    const first = store.open(1, { html: 'first' }).url
    const otherOwner = store.open(2, { html: 'other' }).url
    for (let i = 0; i < 8; i++) store.open(1, { html: String(i) })
    expect(store.read(first)).toBeUndefined()
    expect(store.read(otherOwner)).toBe('other')
    now += 60 * 60 * 1_000
    expect(store.read(otherOwner)).toBeUndefined()
  })
})

describe('native HTML response and frame isolation', () => {
  beforeEach(() => { native.register.mockClear(); native.handle.mockClear() })

  it('uses a separate response policy without a CSP bypass privilege', async () => {
    registerHtmlPreviewScheme()
    expect(native.register).toHaveBeenCalledWith([{ scheme: 'faibots-preview', privileges: { standard: true, secure: true } }])
    installHtmlPreviewProtocol()
    const respond = native.handle.mock.calls[0]![1] as (request: Request) => Response
    const html = '<!doctype html><h1>Preview</h1><script>document.body.dataset.done="yes"</script>'
    const { url } = htmlPreviews.open(99, { html })
    const response = respond(new Request(url))
    expect(response.status).toBe(200)
    expect(await response.text()).toBe(html)
    expect(response.headers.get('content-security-policy')).toBe(HTML_PREVIEW_CSP)
    for (const directive of ["default-src 'none'", "connect-src 'none'", "frame-src 'none'", "worker-src 'none'",
      "object-src 'none'", "base-uri 'none'", "form-action 'none'"]) expect(HTML_PREVIEW_CSP).toContain(directive)
    expect(HTML_PREVIEW_CSP).not.toContain('unsafe-eval')
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(response.headers.get('referrer-policy')).toBe('no-referrer')
    expect(respond(new Request(url, { method: 'POST' })).status).toBe(404)
    htmlPreviews.closeOwner(99)
    expect(respond(new Request(url)).status).toBe(404)
  })

  it('blocks outgoing frame navigation and revokes documents on reload or window destruction', () => {
    const events = new Map<string, (...args: any[]) => void>()
    const window = { webContents: { id: 777,
      on: (name: string, callback: (...args: any[]) => void) => events.set(name, callback),
      once: (name: string, callback: (...args: any[]) => void) => events.set(name, callback) } }
    installHtmlPreviewWindow(window as unknown as BrowserWindow)
    const current = htmlPreviews.open(777, { html: '<p>valid</p>' }).url
    const foreign = htmlPreviews.open(778, { html: '<p>other owner</p>' }).url
    for (const url of ['https://example.test/leak', 'file:///private.html', 'javascript:alert(1)', foreign]) {
      const event = { isMainFrame: false, url, preventDefault: vi.fn() }
      events.get('will-frame-navigate')!(event)
      expect(event.preventDefault).toHaveBeenCalledOnce()
    }
    const same = { isMainFrame: false, url: current + '#details', preventDefault: vi.fn() }
    events.get('will-frame-navigate')!(same)
    expect(same.preventDefault).not.toHaveBeenCalled()
    events.get('did-start-navigation')!({}, current, true, true)
    expect(htmlPreviews.read(current)).toBeDefined()
    events.get('did-start-navigation')!({}, current, false, true)
    expect(htmlPreviews.read(current)).toBeUndefined()
    const renewed = htmlPreviews.open(777, { html: '<p>again</p>' }).url
    events.get('destroyed')!()
    expect(htmlPreviews.read(renewed)).toBeUndefined()
    htmlPreviews.closeOwner(778)
  })
})
