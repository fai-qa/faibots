import { describe, expect, it, vi } from 'vitest'
import { strFromU8, unzipSync } from 'fflate'
import { fromMarkdown, fromReport } from './content'
import { createWord } from './word'
import { createSlides } from './slides'
import { renderVisual } from '../../components/insights/visual-svg'
import { reportHtml } from '../../components/insights/report-html'
import { drawFigure } from './figure'

const title = 'نتائج Doha Q4 — 98%، الملخص'
const mixed = 'راجع Doha Q4 — 98%، ثم اكتب ملخصًا'
const brief = fromMarkdown([
  '# ' + title, '', '## Delivery review', '', 'Delivered 196 out of 200.', '', mixed, '',
  '| المدينة | Planned | Delivered |', '| --- | --- | --- |', '| الدوحة Doha | 200 | 196 |', '',
  '## مراجعة أسبوعية', '', 'تأكد من 2026 Q4 قبل الاعتماد.', '', 'Approved only after review.',
  '', '١٢ Doha orders', '', 'قبل **Doha** وبعد', '', 'Meeting الدوحة on Thursday'
].join('\n'))

async function slides(doc = brief) {
  const files = unzipSync(await createSlides(doc))
  return Object.keys(files).filter(path => /^ppt\/slides\/slide\d+\.xml$/.test(path))
    .flatMap(path => strFromU8(files[path]!).match(/<a:p>[\s\S]*?<\/a:p>/g) ?? [])
}

describe('Arabic and English exports', () => {
  it('isolates each direction in report charts and keeps the donut percentages in their own column', () => {
    const calls: unknown[][] = []
    const draw = {
      direction: 'inherit', textAlign: 'start', scale() {}, fillRect() {}, beginPath() {}, arc() {}, stroke() {},
      fillText(...args: unknown[]) { calls.push([this.direction, this.textAlign, ...args]) }
    }
    const chart = { kind: 'chart' as const, seriesName: 'المنطقة Q4', points: [
      { label: 'مكتب Doha', value: 3 }, { label: 'East Q4', value: 1 }
    ] }
    vi.stubGlobal('document', { createElement: () => ({ getContext: () => draw, toDataURL: () => 'data:' }) })
    try { drawFigure({ ...chart, chartType: 'donut' }) } finally { vi.unstubAllGlobals() }
    expect(calls).toEqual([
      ['rtl', 'left', 'مكتب Doha', 522, 226, 325], ['ltr', 'left', '75.0%', 880, 226],
      ['ltr', 'left', 'East Q4', 522, 274, 325], ['ltr', 'left', '25.0%', 880, 274]
    ])
    const html = reportHtml({ title, summary: mixed, createdAt: 1, id: 'example', cardCount: 1,
      cards: [{ title: 'Q4', updatedAt: 1, content: { ...chart, chartType: 'bar' } }] })
    expect(html).toContain('direction="rtl">مكتب Doha</text>')
    expect(html).toContain('dir="auto">مكتب Doha</th>')
    expect(html).toContain('dir="auto">المنطقة Q4</th>')
  })

  it('respects explicit direction changes after a formatted Word line break', async () => {
    const doc = fromMarkdown('# Agenda\n\n**Notes**  \nراجع **Doha** قبل الاعتماد.  \nBack to English')
    const xml = strFromU8(unzipSync(await createWord(doc))['word/document.xml']!)
    const lines = xml.match(/<w:p>[\s\S]*?<\/w:p>/g)!.filter(p => !p.includes('>Agenda<'))
    expect(lines).toHaveLength(3)
    expect(lines.map(line => line.includes('<w:bidi/>'))).toEqual([false, true, false])
    expect(lines[1]).toMatch(/>راجع <[\s\S]*?<w:b\/>[\s\S]*?>Doha<[\s\S]*?> قبل الاعتماد\.</)
    expect(lines[2]).toContain('>Back to English<')
  })

  it('preserves Windows line endings as exactly one break per line in a report', async () => {
    const doc = fromReport({ title: 'Brief', id: 'test', createdAt: 1, cardCount: 1, summary: '',
      cards: [{ title: 'Weekly', updatedAt: 1, content: { kind: 'note', text: 'English\r\n' + mixed + '\r\nFinal' } }] })
    const lines = await slides(doc)
    expect(lines.some(p => p.includes('<a:t>English</a:t>'))).toBe(true)
    expect(lines.find(p => p.includes('>' + mixed + '<'))).toContain('rtl="1"')
    expect(lines.join('')).not.toContain('\r')
    const xml = strFromU8(unzipSync(await createWord(doc))['word/document.xml']!)
    expect(xml).toContain('>English</w:t>')
    expect(xml.match(/<w:p>[\s\S]*?<\/w:p>/g)!.find(p => p.includes('>' + mixed + '<'))).toContain('<w:bidi/>')
  })

  it('sets slide direction per paragraph, table cell, and repeated footer without changing the numbers', async () => {
    const lines = await slides()
    for (const [phrase, rtl, right] of [
      [title, true, true], [mixed, true, true], ['المدينة', true, true], ['الدوحة Doha', true, true],
      ['Delivered 196 out of 200.', false, false], ['196', false, true], ['Planned', false, false],
      ['Approved only after review.', false, false], ['١٢ Doha orders', false, false],
      ['قبل Doha وبعد', true, true], ['Meeting الدوحة on Thursday', false, false]
    ] as const) {
      const found = lines.filter(line => line.includes('<a:t>' + phrase + '</a:t>'))
      expect(found.length, phrase).toBeGreaterThan(0)
      for (const line of found) {
        expect(line.includes('rtl="1"'), phrase).toBe(rtl)
        expect(line, phrase).toContain(right ? 'algn="r"' : 'algn="l"')
      }
    }
  })

  it('keeps the source paragraph direction on a wrapped continuation starting in English', async () => {
    const lines = await slides(fromMarkdown('# Sales\n\nراجع ' + 'حالة '.repeat(11) + 'Doha Q4'))
    const tail = lines.find(line => line.includes('>Doha Q4<'))
    expect(tail).toContain('rtl="1"')
    expect(tail).toContain('algn="r"')
  })

  it('keeps Word run order and never forces a mixed run into an incompatible writing system', async () => {
    const xml = strFromU8(unzipSync(await createWord(brief))['word/document.xml']!)
    for (const [phrase, rtl] of [[title, true], [mixed, true], ['الدوحة Doha', true],
      ['Meeting الدوحة on Thursday', false], ['١٢ Doha orders', false]] as const) {
      const p = xml.match(/<w:p>[\s\S]*?<\/w:p>/g)!.find(p => p.includes('>' + phrase + '</w:t>'))!
      expect(p, phrase).toBeDefined()
      expect(p.includes('<w:bidi/>'), phrase).toBe(rtl)
      expect(p, phrase).not.toContain('<w:rtl')
    }
    expect(xml).toMatch(/>قبل <\/w:t>[\s\S]*?<w:b\/>[\s\S]*?>Doha<\/w:t>[\s\S]*?> وبعد<\/w:t>/)
  })

  it('keeps the same physical label boxes in SVG and PNG regardless of reading direction', () => {
    const image = renderVisual({ title, caption: '١٢ Doha', diagram: 'process', steps: [
      { name: 'المكتب Q4', detail: 'يبدأ الساعة ١٢' }, { name: 'Next', detail: 'Verify the total' }
    ] })
    for (const source of [image.svg, image.pngSvg]) {
      const row = (text: string) => source.match(/<text [^>]*>[^<]*<\/text>/g)!.find(s => s.includes('>' + text + '<'))!
      expect(row(title)).toContain('direction="rtl"')
      expect(row(title)).toContain('text-anchor="end"')
      expect(row('١٢ Doha')).not.toContain('direction="rtl"')
      expect(row('١٢ Doha')).toContain('text-anchor="start"')
      expect(row('المكتب Q4')).toContain('direction="rtl"')
    }
  })
})
