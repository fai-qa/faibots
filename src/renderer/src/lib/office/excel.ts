import { strToU8, zipSync, type Zippable } from 'fflate'
import type { ExportDocument, ExportRow } from '@shared/export-document'

// A small, write-only SpreadsheetML package. User strings are always inline text,
// including leading "=" and "+". No formulas, relationships to URLs, macros or remote data.
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const rels = 'http://schemas.openxmlformats.org/package/2006/relationships'
const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.'
const xml = (body: string) => strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + body)
const escape = (s: string) => s.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;')
const column = (index: number) => String.fromCharCode(65 + index) // The input contract allows up to 24 columns.

const styles = xml(`<styleSheet xmlns="${main}">
  <fonts count="2">
    <font><sz val="11"/><color rgb="FF1B2938"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF195C62"/><bgColor indexed="64"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFEDF4F5"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="3">
    ${[0, 2, 3].map((fill, i) => `<xf numFmtId="0" fontId="${i === 1 ? 1 : 0}" fillId="${fill}" borderId="0" xfId="0" applyAlignment="1" applyFont="1" applyFill="1"><alignment vertical="center" wrapText="1"/></xf>`).join('')}
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`)

function worksheet(rows: ExportRow[], overview: boolean) {
  const count = Math.max(...rows.map(row => row.length))
  const widths = Array.from({ length: count }, (_, i) => overview ? (i === 0 ? 28 : 86) :
    Math.max(18, Math.min(54, 5 + Math.max(...rows.map(row => String(row[i] ?? '').length)))))
  const cols = widths.map((width, i) => `<col min="${i + 1}" max="${i + 1}" width="${width}" customWidth="1"/>`).join('')
  const data = rows.map((row, i) => {
    const style = !i ? 1 : i % 2 === 0 ? 2 : 0
    const cells = row.map((value, j) => {
      const attrs = `r="${column(j)}${i + 1}" s="${style}"`
      if (typeof value === 'number' && Number(value.toPrecision(15)) === value &&
          (value === 0 || (Math.abs(value) >= 2.2251e-308 && Math.abs(value) < 1e308))) {
        return `<c ${attrs}><v>${value}</v></c>`
      }
      return `<c ${attrs} t="inlineStr"><is><t xml:space="preserve">${escape(String(value))}</t></is></c>`
    }).join('')
    return `<row r="${i + 1}"${!i ? ' ht="32" customHeight="1"' : ''}>${cells}</row>`
  }).join('')
  const ref = 'A1:' + column(count - 1) + rows.length
  return xml(`<worksheet xmlns="${main}"><dimension ref="${ref}"/>
    <sheetViews><sheetView workbookViewId="0" showGridLines="0">
      <pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/>
    </sheetView></sheetViews>
    <sheetFormatPr defaultRowHeight="19"/><cols>${cols}</cols><sheetData>${data}</sheetData>
    ${!overview && rows.length > 1 ? '<autoFilter ref="' + ref + '"/>' : ''}
  </worksheet>`)
}

export function createWorkbook(doc: ExportDocument) {
  const overview: ExportRow[] = [['Section', 'Content'], ['Title', doc.title]]
  function addOverview(row: ExportRow) {
    if (overview.length >= 16_000) throw new Error('Choose fewer messages to keep the Overview sheet within 16,000 rows.')
    overview.push(row)
  }
  const sheets: { name: string; rows: ExportRow[] }[] = [{ name: 'Overview', rows: overview }]
  for (const section of doc.sections) {
    if (!section.blocks.length) addOverview([section.heading, ''])
    for (const block of section.blocks) {
      if (block.kind === 'paragraph') {
        const text = block.runs.map(r => r.text).join('')
        for (const line of text.split('\n')) {
          const chars = Array.from(line)
          for (let i = 0; i < Math.max(chars.length, 1); i += 800) addOverview([section.heading, chars.slice(i, i + 800).join('')])
        }
      } else if (block.kind === 'table') {
        if (sheets.length > 100) throw new Error('Choose up to 100 tables per workbook.')
        const name = 'Table ' + sheets.length
        addOverview([section.heading || 'Data', name])
        sheets.push({ name, rows: block.rows })
      }
    }
  }

  const files: Zippable = {
    '[Content_Types].xml': xml(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
      <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Default Extension="xml" ContentType="application/xml"/>
      <Override PartName="/xl/workbook.xml" ContentType="${mime}sheet.main+xml"/>
      <Override PartName="/xl/styles.xml" ContentType="${mime}styles+xml"/>
      ${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${mime}worksheet+xml"/>`).join('')}
    </Types>`),
    '_rels/.rels': xml(`<Relationships xmlns="${rels}"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': xml(`<workbook xmlns="${main}" xmlns:r="${office}"><sheets>
      ${sheets.map(({ name }, i) => `<sheet name="${name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}
    </sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': xml(`<Relationships xmlns="${rels}">
      <Relationship Id="styles" Type="${office}/styles" Target="styles.xml"/>
      ${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${office}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}
    </Relationships>`),
    'xl/styles.xml': styles
  }
  sheets.forEach(({ rows }, i) => { files['xl/worksheets/sheet' + (i + 1) + '.xml'] = worksheet(rows, i === 0) })
  return zipSync(files, { level: 6 })
}
