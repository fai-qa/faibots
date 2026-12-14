import { useEffect, useState } from 'react'
import { BookOpen, ChartNoAxesColumn, FileCode2, FileText, LibraryBig, Search, Table2 } from 'lucide-react'
import { LIBRARY_FILE_UNAVAILABLE, type ContentLibraryInvoke, type FileCursor, type LibraryFile } from '@shared/content-library'
import { errorMessage, invoke, on } from '../../lib/bridge'
import { useAsync, type AsyncState } from '../../lib/hooks'
import { projectNames } from '../../lib/distinct-names'
import { useData } from '../../store/data'
import { navigate, setDraft, useUi } from '../../store/ui'
import { appendLiteral } from '../../lib/composer-draft'
import { Dialog } from '../ui/Dialog'
import { Button } from '../ui/Button'
import { TextInput } from '../ui/Field'
import { HtmlPreviewDialog } from '../chat/HtmlPreview'
import { canPreviewHtml } from '../../lib/html-preview'
import { PublishedReportDialog } from '../insights/DashboardReport'
import { WorkspacePageFrame } from './WorkspacePageFrame'
import { contentPrompts, exportSheet, libraryCategory, libraryDownloadName, sheetPreview, visibleItems, type LibraryCategory, type LibraryItem } from './content-model'

const categories = { all: 'All', document: 'Documents', sheet: 'Sheets', page: 'Pages', report: 'Reports' } as const
const icons = { document: FileText, sheet: Table2, page: BookOpen, report: ChartNoAxesColumn } as const
const labels = { document: 'Document', sheet: 'Sheet', page: 'Page', report: 'Report' } as const
type FilePage = ContentLibraryInvoke['library:files']['res']

function useFilePages(term: string, category: LibraryCategory, refresh: number) {
  const [state, setState] = useState<{ items: LibraryFile[]; next?: FileCursor; busy: boolean; error?: string }>({ items: [], busy: true })
  const [cursor, setCursor] = useState<FileCursor>()
  useEffect(() => {
    let current = true
    if (category === 'report') { setState({ items: [], busy: false }); return }
    setState(previous => cursor ? { ...previous, busy: true, error: undefined } : { items: [], busy: true })
    const request = { query: term, kind: category === 'all' ? undefined : category === 'page' ? 'html' as const : category, before: cursor }
    void invoke('library:files', request).then((page: FilePage) => {
      if (current) setState(previous => ({ items: cursor ? [...previous.items, ...page.items] : page.items, next: page.next, busy: false }))
    }, err => { if (current) setState(previous => ({ ...previous, busy: false, error: errorMessage(err) })) })
    return () => { current = false }
  }, [term, category, refresh, cursor])
  return { ...state, more: () => setCursor(state.next) }
}

function downloadText(name: string, body: string, spreadsheet = false) {
  const url = URL.createObjectURL(new Blob([body], { type: spreadsheet ? 'text/csv;charset=utf-8' : 'text/plain;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  try { link.click() } finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000) }
}

function FilePreview({ file, onClose }: { file: LibraryFile; onClose: () => void }) {
  const snapshot = useAsync(() => invoke('library:read-file', { id: file.id }), [file.id])
  const result = snapshot.data
  const sheet = result && file.kind === 'sheet' ? sheetPreview(result.body, /\.tsv$/i.test(file.name) ? '\t' : ',') : undefined
  const [invalid, setInvalid] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saving, setSaving] = useState(false)
  const [previewHtml, setPreviewHtml] = useState(false)
  useEffect(() => {
    const deleted = on('conv:deleted', ({ conversationId }) => { if (conversationId === file.conversationId) setInvalid(true) })
    const bots = on('bots:changed', () => snapshot.reload())
    const changed = on('conv:changed', ({ conversation }) => { if (conversation.id === file.conversationId) snapshot.reload() })
    return () => { deleted(); bots(); changed() }
  }, [file.conversationId, snapshot.reload])
  const available = !invalid && !snapshot.loading && !snapshot.error && result
  if (previewHtml && available) return <HtmlPreviewDialog html={result.body} onClose={() => setPreviewHtml(false)} />
  async function save() {
    setSaving(true)
    setSaveError('')
    try {
      const current = await invoke('library:read-file', { id: file.id })
      const filename = libraryDownloadName(current.file.name, current.file.kind)
      if (current.file.kind === 'sheet') {
        const csv = exportSheet(current.body, /\.tsv$/i.test(current.file.name) ? '\t' : ',')
        downloadText(filename, csv, true)
      } else downloadText(filename, current.body)
    } catch (error) {
      const message = errorMessage(error)
      if (message === LIBRARY_FILE_UNAVAILABLE) setInvalid(true)
      else setSaveError('Could not save this copy. ' + message)
    } finally { setSaving(false) }
  }
  return <Dialog title={file.name} width={740} onClose={onClose} description={'Chat snapshot · ' + file.source} footer={<>
    <Button size="sm" onClick={() => navigate({ kind: 'conversation', id: file.conversationId })}>Open source chat</Button>
    {available && file.kind === 'html' && canPreviewHtml('html', result.body) && <Button size="sm" onClick={() => setPreviewHtml(true)}>Preview HTML</Button>}
    {available && <Button size="sm" disabled={saving} onClick={() => void save()}>{file.kind === 'sheet' ? 'Download CSV' : 'Save text copy'}</Button>}
  </>}>
    {snapshot.loading && <p role="status">Opening snapshot…</p>}
    {(invalid || snapshot.error) && <p role="alert">{invalid ? LIBRARY_FILE_UNAVAILABLE : snapshot.error}
      {!invalid && snapshot.error !== LIBRARY_FILE_UNAVAILABLE && <button className="ml-2 underline" onClick={snapshot.reload}>Retry</button>}</p>}
    {available && saveError && <p role="alert">{saveError}</p>}
    {available && (sheet ? <div>{sheet.rows.length ? <div className="max-h-[48vh] overflow-auto rounded-lg border border-line-soft">
      <table className="w-full border-collapse text-left text-[13px]"><caption className="sr-only">{file.name} spreadsheet preview</caption><tbody>
        {sheet.rows.map((row, i) => <tr key={i} className="odd:bg-hover">{row.map((cell, j) => <td key={j} className="max-w-72 whitespace-pre-wrap break-words border-b border-line-soft px-3 py-2 align-top">{cell}</td>)}</tr>)}
      </tbody></table></div> : <p>This sheet is empty.</p>}
      <p className="mt-2 text-xs text-fg-3">CSV exports keep formula-like cells as text.</p>
      {sheet.cropped && <p className="mt-2 text-xs text-fg-3">Preview limited to 24 rows, 16 columns and 400 characters per cell. The CSV download includes all rows and columns.</p>}</div>
      : <div><pre className="selectable max-h-[48vh] overflow-auto whitespace-pre-wrap break-words text-[13px]">{result.body.slice(0, 48_000) || 'This file is empty.'}</pre>
        {result.body.length > 48_000 && <p className="mt-2 text-xs text-fg-3">Preview limited to 48,000 characters. Save the text copy for the full snapshot.</p>}</div>)}
  </Dialog>
}

function LibraryResults({ term, category, refresh, reload, choose, pages, reports }: {
  term: string; category: LibraryCategory; refresh: number; reload: () => void; choose: (item: LibraryItem) => void
  pages: AsyncState<LibraryItem[]>; reports: AsyncState<LibraryItem[]>
}) {
  const files = useFilePages(term, category, refresh)
  const fileItems: LibraryItem[] = files.items.map(file => ({ kind: 'file', file, id: file.id, title: file.name, source: file.source, createdAt: file.createdAt }))
  const items = visibleItems([...fileItems, ...(pages.data ?? []), ...(reports.data ?? [])], term, category)
  const busy = files.busy || pages.loading || reports.loading
  const error = files.error || pages.error || reports.error
  return <section aria-label="Saved content" className="min-w-0 space-y-3">
    {error && <div role="alert" className="rounded-lg border border-line-soft p-3 text-ui">Some content could not load. {error} <button className="underline" onClick={reload}>Retry</button></div>}
    {busy && <p role="status" className="text-ui text-fg-3">Loading content…</p>}
    {!busy && !error && !items.length && <div className="rounded-xl border border-dashed border-line-soft px-5 py-7 text-center">
      <LibraryBig size={25} aria-hidden className="mx-auto mb-3 text-accent-fg" /><h2 className="font-semibold">{term || category !== 'all' ? 'No matching content' : 'Your library is empty'}</h2>
      <p className="mt-1 text-ui text-fg-3">{term || category !== 'all' ? 'Try another name, source or category.' : 'Start with a prompt below, save a Page to a project, or publish a dashboard report.'}</p></div>}
    {!!items.length && <ul className="divide-y divide-line-soft overflow-hidden rounded-xl border border-line-soft">
      {items.map(item => { const kind = libraryCategory(item), Icon = item.kind === 'file' && item.file.kind === 'html' ? FileCode2 : icons[kind]
        return <li key={item.kind + ':' + item.id} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-3 sm:px-4">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-active text-accent-fg"><Icon size={19} aria-hidden /></span>
          <div className="min-w-0 flex-1"><button className="block max-w-full truncate text-left text-sm font-semibold hover:underline" onClick={() => choose(item)}>{item.title}</button>
            <span className="block truncate text-xs text-fg-3">{labels[kind]} · {item.source}</span>
            {item.kind === 'report' && item.report.summary && <p className="line-clamp-2 text-xs text-fg-2">{item.report.summary}</p>}</div>
          <time className="text-xs text-fg-3" dateTime={new Date(item.createdAt).toISOString()} title={new Date(item.createdAt).toLocaleString()}>{new Date(item.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
          {item.kind === 'file' && <Button size="sm" variant="ghost" aria-label={'Open source chat for ' + item.title} onClick={() => navigate({ kind: 'conversation', id: item.file.conversationId })}>Source chat</Button>}
        </li> })}</ul>}
    {files.next && <Button size="sm" disabled={files.busy} onClick={files.more}>Load more files</Button>}
  </section>
}

export function ContentLibrary() {
  const [search, setSearch] = useState(''), [term, setTerm] = useState('')
  const [category, setCategory] = useState<LibraryCategory>('all')
  const [fileVersion, setFileVersion] = useState(0), [pageVersion, setPageVersion] = useState(0), [reportVersion, setReportVersion] = useState(0)
  const [file, setFile] = useState<LibraryFile>(), [reportId, setReportId] = useState('')
  useEffect(() => { const t = setTimeout(() => setTerm(search.trim()), 160); return () => clearTimeout(t) }, [search])
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout>
    const reload = () => { clearTimeout(timeout); timeout = setTimeout(() => setFileVersion(n => n + 1), 500) }
    const subscriptions = [on('dashboard:changed', () => setReportVersion(n => n + 1)), on('journey:changed', () => setPageVersion(n => n + 1)),
      on('conv:deleted', reload), on('conv:changed', ({ conversation }) => { if (conversation.unreadCount === 0) reload() }), on('bots:changed', reload),
      on('conv:entry', ({ entry }) => { if (entry.toolCall?.status === 'done' && ['write_file', 'html_preview'].includes(entry.toolCall.toolName)) reload() })]
    return () => { clearTimeout(timeout); subscriptions.forEach(unsubscribe => unsubscribe()) }
  }, [])
  const projects = useData(s => s.projects)
  const includePages = category === 'page' || category === 'all'
  const includeReports = category === 'report' || category === 'all'
  const pages = useAsync(async () => {
    if (!includePages) return []
    const labels = projectNames(projects)
    const results = await Promise.all(projects.map(async project => {
      const content = await invoke('content:project', { projectId: project.id })
      return content.pages.map((page): LibraryItem => ({ kind: 'page', id: page.id, projectId: project.id, title: page.name, source: labels.get(project.id)!, createdAt: page.createdAt }))
    }))
    return results.flat()
  }, [projects, includePages, pageVersion])
  const reports = useAsync(async () => includeReports ? (await invoke('reports:list', undefined)).map((report): LibraryItem => ({
    kind: 'report', id: report.id, title: report.title, source: 'Dashboard', report, createdAt: report.createdAt
  })) : [], [includeReports, reportVersion])
  const select = (item: LibraryItem) => {
    if (item.kind === 'file') setFile(item.file)
    else if (item.kind === 'page') navigate({ kind: 'project', id: item.projectId, pageId: item.id })
    else setReportId(item.id)
  }
  const draft = (text: string) => {
    const old = useUi.getState().drafts['new-chat'] ?? { text: '', attachmentPaths: [] }
    setDraft('new-chat', appendLiteral(old, text))
    navigate({ kind: 'new-chat' })
  }
  return <WorkspacePageFrame title="Library"><div className="flex flex-wrap items-end justify-between gap-3">
    <div><h2 className="text-xl font-semibold">Saved content</h2><p className="mt-1 text-ui text-fg-3">Find files written in chat, project Pages and published reports.</p></div>
    <label className="relative w-full sm:max-w-xs"><Search aria-hidden size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-fg-3" />
      <TextInput className="pl-9" aria-label="Search library" placeholder="Search by name or source" value={search} onChange={e => setSearch(e.target.value)} /></label></div>
    <div role="group" aria-label="Content categories" className="flex flex-wrap gap-2">{(Object.keys(categories) as LibraryCategory[]).map(key =>
      <button key={key} aria-pressed={category === key} className={'rounded-full border border-line-soft px-3 py-1.5 text-[13px] ' + (category === key ? 'bg-active font-semibold text-accent-fg' : 'text-fg-2 hover:bg-hover')} onClick={() => setCategory(key)}>{categories[key]}</button>)}</div>
    <LibraryResults key={category + ':' + term + ':' + fileVersion} term={term} category={category} refresh={fileVersion} reload={() => { setFileVersion(n => n + 1); pages.reload(); reports.reload() }} choose={select} pages={pages} reports={reports} />
    <section aria-label="Ready prompts"><h2 className="mb-2 text-sm font-semibold">Start with a prompt</h2><div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {contentPrompts.map(prompt => { const Icon = icons[prompt.kind]; return <button key={prompt.kind} onClick={() => draft(prompt.text)}
        className="flex items-center gap-3 rounded-xl border border-line-soft px-3 py-3 text-left text-ui font-medium hover:bg-hover">
        <Icon size={17} aria-hidden className="text-accent-fg" />{prompt.title}</button> })}</div></section>
    {file && <FilePreview file={file} onClose={() => setFile(undefined)} />}
    {reportId && <PublishedReportDialog id={reportId} onClose={() => setReportId('')} />}
  </WorkspacePageFrame>
}
