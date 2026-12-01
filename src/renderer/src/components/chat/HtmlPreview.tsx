import { useEffect, useState } from 'react'
import { Code, Download, Eye, Monitor, RotateCcw, Smartphone } from 'lucide-react'
import clsx from 'clsx'
import { Dialog } from '../ui/Dialog'
import { invoke, isMockBridge, errorMessage } from '../../lib/bridge'
import { downloadHtml, staticHtmlPreview } from '../../lib/html-preview'

export function HtmlPreviewDialog({ html, onClose, initialView = 'preview' }: { html: string; onClose: () => void; initialView?: 'preview' | 'code' }) {
  const [view, setView] = useState<'preview' | 'code'>(initialView)
  const [mobile, setMobile] = useState(false)
  const [url, setUrl] = useState<string>()
  const [error, setError] = useState<string>()
  const [restart, setRestart] = useState(0)
  const mock = isMockBridge()

  useEffect(() => {
    if (mock) return
    setUrl(undefined)
    setError(undefined)
    let live = true
    let ownedUrl: string | undefined
    const release = (value: string) => { void invoke('preview:html-close', { url: value }).catch(() => {}) }
    void invoke('preview:html-open', { html }).then(result => {
      ownedUrl = result.url
      if (live) setUrl(result.url)
      else release(result.url)
    }).catch(cause => { if (live) setError(errorMessage(cause)) })
    return () => { live = false; if (ownedUrl) release(ownedUrl) }
  }, [html, mock])

  const action = 'inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 text-[12.5px] hover:bg-hover'
  return <Dialog title="HTML preview" onClose={onClose} width={1200} className="h-[86vh]" bodyClassName="flex min-h-0 flex-col !p-0"
    description={mock ? 'Static browser preview. Open the desktop app for page interactions.' : 'Page interactions run locally. External resources and connections are blocked.'}>
    <div className="flex flex-wrap items-center gap-1 border-b border-line px-4 py-2">
      <div role="group" aria-label="HTML output view" className="flex items-center gap-1">
        <button className={clsx(action, view === 'preview' && 'bg-active text-fg')} type="button" aria-pressed={view === 'preview'} onClick={() => setView('preview')}><Eye size={14} />Preview</button>
        <button className={clsx(action, view === 'code' && 'bg-active text-fg')} type="button" aria-pressed={view === 'code'} onClick={() => setView('code')}><Code size={14} />Code</button>
      </div>
      {view === 'preview' && <div role="group" aria-label="Preview width" className="ml-auto flex items-center gap-1">
        <button type="button" className={clsx(action, !mobile && 'bg-active text-fg')} aria-pressed={!mobile} onClick={() => setMobile(false)}><Monitor size={14} />Desktop</button>
        <button type="button" className={clsx(action, mobile && 'bg-active text-fg')} aria-pressed={mobile} onClick={() => setMobile(true)}><Smartphone size={14} />Mobile</button>
      </div>}
      {view === 'preview' && <button type="button" className={action} onClick={() => setRestart(value => value + 1)}><RotateCcw size={14} />Restart</button>}
      <button type="button" className={clsx(action, view === 'code' && 'ml-auto')} onClick={() => downloadHtml(html)}><Download size={14} />Save HTML</button>
    </div>
    <div className={clsx('min-h-0 flex-1 overflow-auto bg-sunken p-3', view !== 'preview' && 'hidden')}>
      {error ? <p role="alert" className="p-5 text-ui text-danger-fg">{error} The code is still available.</p> : !mock && !url ? <p role="status" className="p-5 text-ui text-fg-2">Opening preview…</p> :
        <iframe key={restart} title="Generated HTML page" tabIndex={0} src={url} srcDoc={mock ? staticHtmlPreview(html) : undefined}
          sandbox={mock ? '' : 'allow-scripts'} referrerPolicy="no-referrer"
          allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'"
          className="mx-auto block h-full min-h-[260px] max-w-full rounded-lg border border-line bg-white"
          style={{ width: mobile ? 390 : '100%' }} />}
    </div>
    {view === 'code' && <pre aria-label="HTML source" tabIndex={0} className="min-h-0 flex-1 overflow-auto whitespace-pre-wrap break-words bg-sunken p-4 font-mono text-[12px] text-fg">{html}</pre>}
    <p className="border-t border-line px-5 py-2 text-[11.5px] text-fg-3">Self-contained HTML, CSS and JavaScript. Remote images, libraries and APIs stay offline in this preview.</p>
  </Dialog>
}
