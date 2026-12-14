import PowerPoint from 'pptxgenjs'
import { pageTables, type ExportDocument, type ExportRow } from '@shared/export-document'
import { startsRtl } from '../export-direction'

const accent = '195C62'
const ink = '1B2938'

function direction(value: string | number): { rtlMode: boolean; align: 'left' | 'right' } {
  const rtlMode = typeof value === 'string' && startsRtl(value)
  return { rtlMode, align: typeof value === 'number' || rtlMode ? 'right' : 'left' }
}

// Artificial wraps must keep the paragraph's direction, even on the next slide.
function linesOf(body: string) {
  return body.split(/\r\n?|\n/).flatMap(line => {
    const options = direction(line)
    return wrapped(line, 64).map(text => ({ text, options }))
  })
}
const paragraphs = (lines: ReturnType<typeof linesOf>) => lines.map(({ text, options }, i) => ({
  text, options: { ...options, breakLine: i < lines.length - 1 }
}))

// Wrap at words where possible. Count wide characters conservatively and preserve explicit breaks.
function wrapped(text: string, width: number): string[] {
  return text.split(/\r\n?|\n/).flatMap(line => {
    const chars = Array.from(line)
    const parts: string[] = []
    let start = 0, lastSpace = -1, used = 0
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i]!
      used += /[\u2e80-\uffff]|\p{Extended_Pictographic}/u.test(ch) ? 2 : 1
      if (used > width && i > start) {
        const end = lastSpace > start ? lastSpace + 1 : i
        parts.push(chars.slice(start, end).join(''))
        start = end
        i = end - 1
        lastSpace = -1
        used = 0
      } else if (ch === ' ') lastSpace = i
    }
    return [...parts, chars.slice(start).join('')]
  })
}

export async function createSlides(data: ExportDocument) {
  const deck = new PowerPoint()
  deck.layout = 'LAYOUT_WIDE'
  deck.author = 'faibots'
  deck.title = data.title
  let number = 0
  function page(heading: string, cover = false) {
    if (++number > 250) throw new Error('This would create over 250 slides. Choose a smaller selection or export to Word.')
    const slide = deck.addSlide()
    if (cover) slide.background = { color: '18313C' }
    slide.addShape(deck.ShapeType.rect, { x: 0, y: 0, w: 40 / 3, h: 0.09,
      fill: { color: cover ? '6CC6B5' : accent }, line: { transparency: 100 } })
    const titleSize = (heading || data.title).length > 92 ? 21 : cover ? 39 : 29
    slide.addText(heading || data.title, {
      x: 0.63, y: cover ? 1.5 : 0.24, w: 12.06, h: cover ? 1.7 : 1.04, fontSize: titleSize,
      bold: true, color: cover ? 'FFFFFF' : ink, margin: 0,
      fit: 'shrink', ...direction(heading || data.title)
    })
    if (heading) slide.addText(data.title, {
      x: 0.63, y: 6.95, w: 11, h: 0.35, fit: 'shrink', fontSize: 12, margin: 0, color: '506C72', ...direction(data.title)
    })
    slide.addText(String(number), { x: 11.9, y: 6.95, w: 0.8, h: 0.35, align: 'right', margin: 0,
      fontSize: 12, bold: true, color: cover ? '6CC6B5' : accent })
    return slide
  }
  for (const { heading, blocks } of data.sections) {
    let text: ReturnType<typeof linesOf> = []
    function flush() {
      if (!text.length) return
      const cover = number === 0 && !heading && data.sections.length > 1 && text.length <= 5 &&
        blocks.every(block => block.kind === 'paragraph')
      page(heading, cover).addText(paragraphs(text), {
        x: 0.67, y: cover ? 3.4 : 1.51, w: 12, h: cover ? 2.9 : 5.2, valign: 'top', margin: 0, fit: 'shrink',
        fontSize: 21, color: cover ? 'D5EDE8' : ink
      })
      text = []
    }
    const paragraph = (body: string) => {
      const lines = linesOf(body)
      if (text.length && text.length + lines.length > 10) flush()
      if (text.length) text.push({ text: '', options: direction('') })
      for (const line of lines) {
        if (text.length === 11) flush()
        text.push(line)
      }
    }
    function grid(rows: ExportRow[]) {
      const columns = rows[0]!.length
      const heights = rows.map(row => Math.max(...row.map(cell =>
        wrapped(String(cell), Math.floor(92 / columns)).length)) * 0.235 + 0.22)
      // A cell with pages of prose cannot fit into a PowerPoint row. Keep it as editable text instead.
      if (heights.some(height => height + heights[0]! > 5.15)) {
        for (const row of rows) paragraph(row.join('  |  '))
        flush()
        return
      }
      const intro = text.length * 0.46
      if (intro + heights.reduce((sum, h) => sum + h, 0) > 5.15) flush()
      let next = 1
      do {
        const onPage = [rows[0]!]
        const rowH = [heights[0]!]
        let used = heights[0]!
        while (next < rows.length && used + heights[next]! <= 5.15) {
          used += heights[next]!
          rowH.push(heights[next]!)
          onPage.push(rows[next++]!)
        }
        const slide = page(heading)
        let y = 1.4
        if (text.length) {
          slide.addText(paragraphs(text), { x: 0.63, y, w: 12.06, h: intro, margin: 0, fontSize: 19, color: ink, fit: 'shrink' })
          text = []
          y += intro + 0.1
        }
        slide.addTable(onPage.map((row, i) => row.map(cell => ({
          text: String(cell), options: {
            color: i ? ink : 'FFFFFF', bold: i === 0, ...direction(cell),
            fill: { color: !i ? accent : i % 2 ? 'EDF4F5' : 'FFFFFF' }
          }
        }))), {
          x: 0.63, y, w: 12.06, rowH, autoPage: false, margin: 0.075, fontSize: 14,
          border: { color: 'D4E0E2', pt: 0.5 }
        })
      } while (next < rows.length)
    }
    for (const block of blocks) {
      if (block.kind === 'paragraph') paragraph(block.runs.map(run => run.text).join(''))
      else {
        if (block.kind === 'figure') {
          flush()
          const slide = page(heading)
          const height = block.caption ? 4.9 : 5.4
          slide.addImage({ data: block.data, x: 20 / 3 - height, y: 1.38, w: 2 * height, h: height,
            altText: heading + '. The next slide contains the chart values.' })
          if (block.caption) slide.addText(block.caption, { x: 0.63, y: 6.34, w: 12.06, h: 0.49, margin: 0,
            fit: 'shrink', fontSize: 13, color: '506C72', ...direction(block.caption) })
        } else for (const rows of pageTables(block.rows)) grid(rows)
      }
    }
    flush()
    if (!blocks.length) page(heading)
  }
  if (!number) page('')
  return new Uint8Array(await deck.write({ outputType: 'arraybuffer', compression: true }) as ArrayBuffer)
}
