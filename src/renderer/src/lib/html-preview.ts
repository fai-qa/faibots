import { isValidElement, type ReactNode } from 'react'
import { MAX_HTML_PREVIEW_BYTES } from '@shared/html-preview'

/** Syntax highlighting adds spans; retain exactly the original code text, not markup. */
export function codeText(node: ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(codeText).join('')
  if (isValidElement<{ children?: ReactNode }>(node)) return codeText(node.props.children)
  return ''
}

export function canPreviewHtml(language: string | undefined, source: string): boolean {
  return /^(html|htm)$/i.test(language ?? '') && !!source.trim() && new TextEncoder().encode(source).length <= MAX_HTML_PREVIEW_BYTES
}

export function downloadHtml(source: string): void {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/html;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'page.html'
  document.body.append(link)
  link.click()
  link.remove()
  // Give Chromium time to start the transfer before releasing this local object URL.
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** Browser-only UI preview is deliberately static; native previews use their own response CSP. */
export function staticHtmlPreview(source: string): string {
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; frame-src 'none'; object-src 'none'; form-action 'none'; base-uri 'none'">${source}`
}
