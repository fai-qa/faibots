import {
  AlignmentType, BorderStyle, Document, Footer, HeadingLevel, ImageRun, Packer, PageNumber,
  Paragraph, Table, TableCell, TableLayoutType, TableRow, TextRun, WidthType
} from 'docx'
import { pageTables, type ExportDocument, type ExportRow, type ExportRun } from '@shared/export-document'

const accent = '195C62'
const inset = { top: 82, bottom: 82, left: 105, right: 105 }
const edge = { style: BorderStyle.SINGLE, size: 5, color: 'D4E0E2' }
const rtl = (text: string) => /^[^\p{L}]*[\u0590-\u08ff]/u.test(text)

function runs(fragments: ExportRun[], size = 22, color = '1B2938') {
  return fragments.flatMap(({ text, bold, italic, code }) => text.split('\n').map((line, i) => new TextRun({
    text: line, break: i ? 1 : 0, bold, italics: italic, rightToLeft: rtl(line),
    color, font: code ? 'Consolas' : 'Calibri', size: code ? size - 2 : size
  })))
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
        children.push(new Paragraph({ children: runs(block.runs), bidirectional: rtl(block.runs.map(r => r.text).join('')),
          spacing: { after: 145, line: 298 } }))
      } else if (block.kind === 'table') {
        for (const rows of pageTables(block.rows)) children.push(table(rows), new Paragraph({ spacing: { after: 100 } }))
      } else {
        const png = Uint8Array.from(atob(block.data.split(',')[1]!), c => c.charCodeAt(0))
        children.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: !!block.caption, spacing: { after: 120 }, children: [
          new ImageRun({ type: 'png', data: png, transformation: { width: 624, height: 312 },
            altText: { name: 'Chart', title: section.heading, description: section.heading + '. Values follow in the table.' } })
        ] }))
        if (block.caption) children.push(new Paragraph({ spacing: { after: 145 },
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
