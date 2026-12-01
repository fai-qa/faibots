import { useState } from 'react'
import { Code, Eye, FileCode2 } from 'lucide-react'
import type { HtmlArtifact } from '@shared/html-preview'
import { HtmlPreviewDialog } from './HtmlPreview'

export function HtmlArtifactCard({ artifact }: { artifact: HtmlArtifact }) {
  const [view, setView] = useState<'preview' | 'code'>()
  return <>
    <section aria-label={`HTML output: ${artifact.name}`} className="w-full max-w-[620px] overflow-hidden rounded-xl border border-line bg-pane">
      <div className="flex items-center gap-3 px-4 pt-4">
        <span className="rounded-lg bg-active p-2 text-fg-2"><FileCode2 size={20} aria-hidden /></span>
        <div className="min-w-0"><h3 className="truncate text-ui font-medium">{artifact.name}</h3><p className="text-xs text-fg-3">Saved visual output</p></div>
      </div>
      <p className="break-all px-4 pt-3 text-xs text-fg-3">{artifact.sourcePath} · Version {artifact.sha256.slice(0, 8)}</p>
      <p className="px-4 pt-1 text-xs text-fg-3">This snapshot stays available after the file changes.{artifact.redacted ? ' Stored secrets were removed.' : ''}</p>
      <div className="flex flex-wrap gap-2 p-4">
        <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-ink px-3 text-sm font-medium text-on-ink" onClick={() => setView('preview')}><Eye size={15} />Preview HTML</button>
        <button type="button" className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-line px-3 text-sm hover:bg-hover" onClick={() => setView('code')}><Code size={15} />View code</button>
      </div>
    </section>
    {view && <HtmlPreviewDialog html={artifact.html} initialView={view} onClose={() => setView(undefined)} />}
  </>
}
