import { describe, expect, it, vi } from 'vitest'
import { printDocument, printHtml } from './export-pdf'

const printer = vi.hoisted(() => ({ print: vi.fn(), destroy: vi.fn(), unhandle: vi.fn() }))
vi.mock('electron', () => ({
  session: { fromPartition: () => ({
    webRequest: { onBeforeRequest: vi.fn() }, protocol: { handle: vi.fn(), unhandle: printer.unhandle }
  }) },
  BrowserWindow: class {
    webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn(), loadURL: vi.fn(), printToPDF: printer.print }
    isDestroyed = () => false
    destroy = printer.destroy
  }
}))

describe('PDF print document', () => {
  it('uses each line’s reading direction for mixed Windows notes and keeps the text unchanged', () => {
    const text = 'Doha Q4\r\nراجع Doha Q4 — 98%، ثم اكتب ملخصًا'
    const html = printHtml({ title: 'Notes', sections: [{ heading: '', blocks: [{ kind: 'paragraph', runs: [{ text }] }] }] })
    expect(html).toContain('<p dir="auto">' + text + '</p>')
    expect(html).toContain('unicode-bidi:plaintext')
  })

  it('serializes native access and releases the session after a readable timeout', async () => {
    vi.useFakeTimers()
    try {
      const doc = { title: 'Test', sections: [] }
      const result = new Uint8Array([1])
      printer.print.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(result)
      const timeout = expect(printDocument(doc)).rejects.toThrow(/30 seconds.*fewer messages or cards/)
      await expect(printDocument(doc)).rejects.toThrow(/Wait for the current PDF/)
      await vi.advanceTimersByTimeAsync(30_000)
      await timeout
      expect(printer.destroy).toHaveBeenCalledTimes(1)
      expect(printer.unhandle).toHaveBeenCalledTimes(1)
      await expect(printDocument(doc)).resolves.toEqual(result)
    } finally { vi.useRealTimers() }
  })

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
