import { describe, expect, it, vi } from 'vitest'
import { printHtml } from './export-pdf'

vi.mock('electron', () => ({}))

describe('PDF print document', () => {
  it('prints escaped text and tables without active links or executable markup', () => {
    const html = printHtml({ title: 'Q1 & Q2', sections: [{ heading: '<script>', blocks: [
      { kind: 'paragraph', runs: [{ text: '<img src="file:///private">', bold: true }, { text: 'مرحبا' }] },
      { kind: 'table', rows: [['City', 'Count'], ['<a href="https://example.invalid">', 0]] }
    ] }] })
    expect(html).toContain('Q1 &amp; Q2')
    expect(html).toContain('&lt;script&gt;')
    expect(html).toContain('<strong>&lt;img')
    expect(html).toContain('مرحبا')
    expect(html).toContain('<td dir="auto">0</td>')
    expect(html).not.toMatch(/<a |<script|<img |<iframe|<link |<object/)
  })

  it.each(['https://example.invalid/', 'file:///test', 'data:image/svg+xml;base64,AAA', 'data:image/png;base64,iVBORw0KGgoAAA" onerror="x'])(
    'rejects non-PNG or untrusted image sources', data => {
      expect(() => printHtml({ title: 'Test', sections: [{ heading: 'Test', blocks: [{ kind: 'figure', data }] }] })).toThrow()
    }
  )

  it('rejects arbitrary HTML instead of letting the renderer print a supplied page', () => {
    expect(() => printHtml({ html: '<a href="https://example.invalid">x</a>' })).toThrow()
  })
})
