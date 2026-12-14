import type { DashboardReport } from '@shared/dashboard-report'
import { checkedDocument, type ExportDocument } from '@shared/export-document'
import { invoke } from '../bridge'
import { fromMarkdown, fromReport } from './content'
import { drawFigure } from './figure'

const mime = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf'
}
export type FileFormat = keyof typeof mime

export function downloadName(title: string, format: FileFormat) {
  const name = title.replace(/[^\p{L}\p{N} _-]+/gu, ' ').trim().replace(/\s+/g, '-')
  return 'faibots-' + (name && name !== 'faibots' ? Array.from(name).slice(0, 68).join('') : 'document') + '.' + format
}

// Closing a dialog suppresses its download. Wait for its native print to release
// the shared session, then skip any queued request whose dialog also closed.
let pdfReady = Promise.resolve()
function queuePdf(doc: ExportDocument, signal: AbortSignal) {
  const job = pdfReady.then(() => signal.aborted ? undefined : invoke('export:pdf', doc))
  pdfReady = job.then(() => {}, () => {})
  return job
}

export type ExportSource = string | DashboardReport | ExportDocument

export async function downloadDocument(format: FileFormat, source: ExportSource, signal: AbortSignal) {
  const doc = typeof source === 'string' ? fromMarkdown(source) :
    'sections' in source ? checkedDocument(source) : fromReport(source, format === 'xlsx' ? undefined : drawFigure)
  const bytes = format === 'docx' ? await (await import('./word')).createWord(doc) :
    format === 'xlsx' ? (await import('./excel')).createWorkbook(doc) :
    format === 'pptx' ? await (await import('./slides')).createSlides(doc) :
    await queuePdf(doc, signal)
  if (!bytes || signal.aborted) return
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime[format] }))
  const link = document.createElement('a')
  link.href = url
  link.download = downloadName(doc.title, format)
  document.body.append(link)
  try { link.click() } finally {
    link.remove()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }
}
