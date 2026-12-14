import { useEffect, useRef, useState } from 'react'
import { FileSpreadsheet, FileText, Presentation, FileDown } from 'lucide-react'
import type { DashboardReport } from '@shared/dashboard-report'
import type { FileFormat } from '../../lib/office/download'
import { errorMessage } from '../../lib/bridge'
import { Button } from './Button'

const formats = [
  ['docx', 'Word', FileText],
  ['xlsx', 'Excel', FileSpreadsheet],
  ['pptx', 'PowerPoint', Presentation],
  ['pdf', 'PDF', FileDown]
] as const

export function ExportButtons({ source, disabled }: { source: () => string | DashboardReport | Promise<DashboardReport>; disabled?: boolean }) {
  const [pending, setPending] = useState<FileFormat>()
  const [status, setStatus] = useState<{ text: string; error?: boolean }>()
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function download(format: FileFormat, name: string) {
    if (active.current) return
    const job = new AbortController()
    active.current = job
    setPending(format)
    setStatus({ text: 'Preparing ' + name + ' on this computer…' })
    try {
      const snapshot = await source()
      if (job.signal.aborted) return
      const { downloadDocument } = await import('../../lib/office/download')
      if (job.signal.aborted) return
      await downloadDocument(format, snapshot, job.signal)
      if (!job.signal.aborted) setStatus({ text: name + ' download requested.' })
    } catch (error) {
      if (!job.signal.aborted) setStatus({ error: true, text: errorMessage(error) })
    } finally {
      active.current = null
      if (!job.signal.aborted) setPending(undefined)
    }
  }

  return <div className="space-y-1.5">
    <div role="group" aria-label="Export on this computer" aria-busy={!!pending} className="flex flex-wrap items-center gap-2">
      <span className="mr-1 text-ui font-medium">Save as</span>
      {formats.map(([format, name, icon]) => <Button key={format} size="sm" icon={icon}
        title={'Save as ' + name + ' (.' + format + ') on this computer'}
        disabled={disabled || !!pending} onClick={() => void download(format, name)}>{name}</Button>)}
    </div>
    {status && <p role={status.error ? 'alert' : 'status'} className={'text-[12px] ' + (status.error ? 'text-danger-fg' : 'text-fg-2')}>{status.text}</p>}
  </div>
}
