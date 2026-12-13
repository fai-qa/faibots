import { z } from 'zod'

const run = z.object({ text: z.string(), bold: z.boolean().optional(), italic: z.boolean().optional(), code: z.boolean().optional() })
const row = z.array(z.union([z.string().max(32_767), z.number().finite()])).min(1).max(24)
const block = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('paragraph'), runs: z.array(run).max(8000) }),
  z.object({ kind: z.literal('table'), rows: z.array(row).min(1).max(4000) }),
  z.object({ kind: z.literal('figure'), caption: z.string().max(550).optional(),
    data: z.string().max(2_000_000).regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/) })
])
const schema = z.object({
  title: z.string().max(180),
  sections: z.array(z.object({ heading: z.string().max(140), blocks: z.array(block).max(4000) })).max(2000)
})

export type ExportDocument = z.infer<typeof schema>
export type ExportSection = ExportDocument['sections'][number]
export type ExportBlock = z.infer<typeof block>
export type ExportRun = z.infer<typeof run>
export type ExportRow = z.infer<typeof row>
const blockLimit = 'Choose up to 4,000 paragraphs, tables and figures in total.'

/** The print process receives only inert text, numbers and local chart pixels. */
export function checkedDocument(input: unknown): ExportDocument {
  const result = schema.safeParse(input)
  if (!result.success) {
    const issue = result.error.issues[0]
    if (issue?.code === 'too_big') {
      const field = issue.path.at(-1)
      if (field === 'blocks') throw new Error(blockLimit)
      if (field === 'sections') throw new Error('Choose up to 2,000 sections per file.')
      if (field === 'runs') throw new Error('Split this heavily formatted paragraph into shorter paragraphs.')
      if (field === 'rows') throw new Error('Use up to 4,000 rows per table, including the header.')
      if (issue.path.at(-2) === 'rows') throw new Error('Use up to 24 columns per table.')
      if (issue.path.at(-3) === 'rows') throw new Error('Use up to 32,767 characters per table cell.')
    }
    throw new Error('This content cannot be exported. Check the draft or choose fewer items and try again.')
  }
  let blocks = 0, cells = 0, characters = result.data.title.length, pixels = 0
  for (const section of result.data.sections) {
    characters += section.heading.length
    blocks += section.blocks.length
    for (const part of section.blocks) {
      if (part.kind === 'paragraph') {
        for (const run of part.runs) characters += run.text.length
      } else if (part.kind === 'table') {
        for (const row of part.rows) {
          cells += row.length
          for (const value of row) characters += String(value).length
        }
      } else {
        characters += part.caption?.length ?? 0
        pixels += part.data.length
      }
    }
  }
  if (blocks > 4000) throw new Error(blockLimit)
  if (cells > 16000) throw new Error('Choose up to 16,000 table cells across the entire file.')
  if (characters > 300_000 || pixels > 16_000_000) {
    throw new Error('This export is too large. Choose fewer messages or cards and try again.')
  }
  return result.data
}

/** Repeat the row key on each page of a wide table. A workbook retains the original grid. */
export function pageTables(rows: ExportRow[], columns = 6): ExportRow[][] {
  const count = Math.max(...rows.map(row => row.length))
  const padded = rows.map(row => Array.from({ length: count }, (_, i) => row[i] ?? ''))
  if (count <= columns) return [padded]
  const pages: ExportRow[][] = []
  for (let start = 1; start < count; start += columns - 1) {
    pages.push(padded.map(row => [row[0]!, ...row.slice(start, start + columns - 1)]))
  }
  return pages
}
