import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MAX_HTML_PREVIEW_BYTES } from '@shared/html-preview'
import { canPreviewHtml, codeText, staticHtmlPreview } from '../../lib/html-preview'
import { Markdown } from './Markdown'

describe('HTML output discovery', () => {
  it('offers a preview for an HTML code fence while preserving the source', () => {
    const source = '<!doctype html>\n<html><body><h1>Draft & review</h1></body></html>'
    const output = renderToStaticMarkup(<Markdown text={'```html\n' + source + '\n```'} />)
    expect(output).toContain('Preview')
    expect(output).toContain('Copy code')
    expect(output).not.toContain('<iframe')
    expect(output).not.toContain('<h1>Draft & review</h1>')
  })

  it('does not turn raw HTML, unrelated code or empty output into an executable frame', () => {
    for (const source of ['<script>window.hostTouched=true</script>', '```javascript\nalert(1)\n```', '```html\n\n```']) {
      const output = renderToStaticMarkup(<Markdown text={source} />)
      expect(output).not.toContain('<iframe')
      expect(output).not.toContain('>Preview<')
    }
  })

  it('counts UTF-8 bytes rather than characters and accepts only explicit HTML labels', () => {
    expect(canPreviewHtml('html', '<p>yes</p>')).toBe(true)
    expect(canPreviewHtml('HTM', '<p>yes</p>')).toBe(true)
    for (const label of [undefined, 'javascript', 'xml', 'html-extra']) expect(canPreviewHtml(label, '<p>no</p>')).toBe(false)
    expect(canPreviewHtml('html', 'é'.repeat(MAX_HTML_PREVIEW_BYTES / 2))).toBe(true)
    expect(canPreviewHtml('html', 'é'.repeat(MAX_HTML_PREVIEW_BYTES / 2 + 1))).toBe(false)
  })

  it('recovers exact HTML from nested syntax highlight spans', () => {
    expect(codeText(<code><span>{'<h1>'}</span>Hello <span>{'&amp;'}</span> world{'</h1>\n'}</code>))
      .toBe('<h1>Hello &amp; world</h1>\n')
  })

  it('keeps the browser-only fallback static with its policy first', () => {
    const source = '<meta http-equiv="Content-Security-Policy" content="script-src *"><script>alert(1)</script>'
    const fallback = staticHtmlPreview(source)
    expect(fallback.indexOf("script-src 'none'")).toBeLessThan(fallback.indexOf(source))
    expect(fallback).toContain("default-src 'none'")
  })
})
