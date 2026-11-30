import { randomUUID } from 'node:crypto'
import { protocol, type BrowserWindow } from 'electron'
import { MAX_HTML_PREVIEW_BYTES } from '@shared/html-preview'

export const HTML_PREVIEW_SCHEME = 'faibots-preview'
export const HTML_PREVIEW_CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; connect-src 'none'; frame-src 'none'; child-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'"
const MAX_DOCUMENTS_PER_WINDOW = 8
const LIFETIME_MS = 60 * 60 * 1000
type Document = { owner: number; html: string; expires: number }

/** Bounded, ephemeral content only. No paths, file access, provider requests or persisted data. */
export class HtmlPreviewStore {
  private documents = new Map<string, Document>()
  constructor(private now = Date.now) {}

  private prune() {
    for (const [url, value] of this.documents) if (value.expires <= this.now()) this.documents.delete(url)
  }

  open(owner: number, request: unknown): { url: string } {
    if (!request || typeof request !== 'object' || typeof (request as { html?: unknown }).html !== 'string') {
      throw new Error('An HTML document is required.')
    }
    const html = (request as { html: string }).html
    if (!html.trim()) throw new Error('The HTML document is empty.')
    if (Buffer.byteLength(html, 'utf8') > MAX_HTML_PREVIEW_BYTES) throw new Error('HTML previews are limited to 1 MiB.')
    this.prune()
    const owned = [...this.documents].filter(([, value]) => value.owner === owner)
    while (owned.length >= MAX_DOCUMENTS_PER_WINDOW) this.documents.delete(owned.shift()![0])
    const url = `${HTML_PREVIEW_SCHEME}://document/${randomUUID()}`
    this.documents.set(url, { owner, html, expires: this.now() + LIFETIME_MS })
    return { url }
  }

  read(url: string): string | undefined {
    this.prune()
    // Fragments never change the document. Search strings and other routes are not accepted.
    return this.documents.get(url.split('#')[0]!)?.html
  }

  owns(owner: number, url: string): boolean {
    this.prune()
    return this.documents.get(url.split('#')[0]!)?.owner === owner
  }

  close(owner: number, request: unknown): void {
    if (!request || typeof request !== 'object' || typeof (request as { url?: unknown }).url !== 'string') return
    const url = (request as { url: string }).url.split('#')[0]!
    if (this.owns(owner, url)) this.documents.delete(url)
  }

  closeOwner(owner: number): void {
    for (const [url, value] of this.documents) if (value.owner === owner) this.documents.delete(url)
  }
}

export const htmlPreviews = new HtmlPreviewStore()

/** Called before app.ready. This scheme does NOT bypass CSP or enable service workers. */
export function registerHtmlPreviewScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: HTML_PREVIEW_SCHEME, privileges: { standard: true, secure: true } }])
}

/** A response CSP is separate from the privileged app's unchanged script policy. */
export function installHtmlPreviewProtocol(): void {
  protocol.handle(HTML_PREVIEW_SCHEME, (request) => {
    const html = request.method === 'GET' ? htmlPreviews.read(request.url) : undefined
    return new Response(html ?? 'This preview is no longer available. Reopen it from the conversation.', {
      status: html === undefined ? 404 : 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': HTML_PREVIEW_CSP,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-DNS-Prefetch-Control': 'off',
        'Referrer-Policy': 'no-referrer',
        'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(), clipboard-read=(), clipboard-write=(), usb=(), serial=(), payment=()'
      }
    })
  })
}

/** CSP blocks subresources; this independently prevents a preview navigating out to a remote URL. */
export function installHtmlPreviewWindow(win: BrowserWindow): void {
  const owner = win.webContents.id
  win.webContents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !htmlPreviews.owns(owner, event.url)) event.preventDefault()
  })
  win.webContents.on('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) htmlPreviews.closeOwner(owner)
  })
  win.webContents.once('destroyed', () => htmlPreviews.closeOwner(owner))
}
