import {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, Packer, PageNumber,
  Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType
} from 'docx'
import { pageTables, type ExportDocument, type ExportRow, type ExportRun } from '@shared/export-document'
import { startsRtl as rtl, wordRunDirection } from '../export-direction'

const accent = '195C62'
const inset = { top: 82, bottom: 82, left: 105, right: 105 }
const edge = { style: BorderStyle.SINGLE, size: 5, color: 'D4E0E2' }

function runs(fragments: ExportRun[], size = 22, color = '1B2938') {
  return fragments.flatMap(({ text, bold, italic, code }) => text.split(/\r\n?|\n/).map((line, i) => new TextRun({
    text: line, break: i ? 1 : 0, bold, italics: italic, rightToLeft: wordRunDirection(line),
    color, font: code ? 'Consolas' : 'Calibri', size: code ? size - 2 : size
  })))
}

// Word sets the base direction on a paragraph, not on a break within it.
// Keep hard breaks and formatting together until the writing direction changes.
function paragraphs(fragments: ExportRun[]) {
  const lines: ExportRun[][] = [[]]
  for (const run of fragments) {
    run.text.split(/\r\n?|\n/).forEach((text, i) => {
      if (i) lines.push([])
      lines.at(-1)!.push({ ...run, text })
    })
  }
  const groups: { bidirectional: boolean; parts: ExportRun[] }[] = []
  for (const line of lines) {
    const last = groups.at(-1)
    const value = line.map(part => part.text).join('')
    const bidirectional = value.trim() ? rtl(value) : last?.bidirectional ?? false
    if (!last || last.bidirectional !== bidirectional) groups.push({ bidirectional, parts: line })
    else {
      line[0]!.text = '\n' + line[0]!.text
      last.parts.push(...line)
    }
  }
  return groups.map(({ bidirectional, parts }, index) => new Paragraph({
    children: runs(parts), bidirectional, spacing: { after: index === groups.length - 1 ? 145 : 0, line: 298 }
  }))
}

function table(rows: ExportRow[]) {
  const width = Math.floor(9600 / rows[0]!.length)
  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    layout: TableLayoutType.FIXED, columnWidths: rows[0]!.map(() => width),
    borders: { top: edge, bottom: edge, left: edge, right: edge, insideHorizontal: edge, insideVertical: edge },
    rows: rows.map((row, i) => new TableRow({
      tableHeader: i === 0,
      children: row.map(cell => new TableCell({
        width: { size: width, type: WidthType.DXA }, margins: inset,
        shading: { fill: i === 0 ? accent : i % 2 ? 'FFFFFF' : 'EDF4F5' },
        children: [new Paragraph({ alignment: typeof cell === 'number' ? AlignmentType.RIGHT : AlignmentType.LEFT,
          bidirectional: rtl(String(cell)), spacing: { after: 0 },
          children: runs([{ text: String(cell), bold: i === 0 }], 19, i ? '1B2938' : 'FFFFFF') })]
      }))
    }))
  })
}

export async function createWord(data: ExportDocument) {
  const children: (Paragraph | Table)[] = [new Paragraph({
    heading: HeadingLevel.TITLE, bidirectional: rtl(data.title), spacing: { after: 350 },
    border: { bottom: { style: BorderStyle.SINGLE, size: 16, space: 10, color: accent } },
    children: runs([{ text: data.title, bold: true }], 49)
  })]
  for (const section of data.sections) {
    if (section.heading) children.push(new Paragraph({
      heading: HeadingLevel.HEADING_1, bidirectional: rtl(section.heading), keepNext: true, spacing: { before: 240, after: 145 },
      children: runs([{ text: section.heading, bold: true }], 32, accent)
    }))
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        for (const paragraph of paragraphs(block.runs)) children.push(paragraph)
      } else if (block.kind === 'table') {
        for (const rows of pageTables(block.rows)) children.push(table(rows), new Paragraph({ spacing: { after: 100 } }))
      } else {
        const png = Uint8Array.from(atob(block.data.split(',')[1]!), c => c.charCodeAt(0))
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: !!block.caption, spacing: { after: 120 }, children: [
          new ImageRun({ type: 'png', data: png, transformation: { width: 624, height: 312 },
            altText: { name: 'Chart', title: section.heading, description: section.heading + '. Values follow in the table.' } })
        ] }))
        if (block.caption) children.push(new Paragraph({ bidirectional: rtl(block.caption), spacing: { after: 145 },
          children: runs([{ text: block.caption }], 18, '516678') }))
      }
    }
  }
  const doc = new Document({
    title: data.title, creator: 'faibots',
    sections: [{
      properties: { page: { margin: { top: 1080, bottom: 1080, left: 1130, right: 1130 } } },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT,
        children: [new TextRun({ children: [PageNumber.CURRENT], color: '516678', size: 18 })] })] }) },
      children
    }]
  })
  return new Uint8Array(await Packer.toArrayBuffer(doc))
}
