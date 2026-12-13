import type { DashboardReport } from '@shared/dashboard-report'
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

export async function downloadDocument(format: FileFormat, source: string | DashboardReport, signal: AbortSignal) {
  const doc = typeof source === 'string' ? fromMarkdown(source) : fromReport(source, format === 'xlsx' ? undefined : drawFigure)
  const bytes = format === 'docx' ? await (await import('./word')).createWord(doc) :
    format === 'xlsx' ? (await import('./excel')).createWorkbook(doc) :
    format === 'pptx' ? await (await import('./slides')).createSlides(doc) :
    await invoke('export:pdf', doc)
  if (signal.aborted) return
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
