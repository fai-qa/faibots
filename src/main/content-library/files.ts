import { posix } from 'node:path'
import { LIBRARY_FILE_UNAVAILABLE, type ContentLibraryInvoke, type FileQuery, type LibraryFile, type LibraryFileKind } from '@shared/content-library'
import { type Db, type Row, num, str } from '../store/db'

const PAGE_SIZE = 50
const formats = new Map<string, LibraryFileKind>([
  ['.csv', 'sheet'], ['.tsv', 'sheet'],
  ['.md', 'document'], ['.markdown', 'document'], ['.txt', 'document'],
  ['.html', 'html'], ['.htm', 'html']
])

// Read only redacted chat snapshots. No client-supplied path or current filesystem contents.
const eligible = `
  from entries e join conversations c on c.id=e.conversation_id
  join bots b on b.id=json_extract(e.author,'$.botId') and b.hidden=0
  where c.kind in ('dm','group') and e.kind='tool-call' and json_extract(e.author,'$.kind')='bot'
    and coalesce(json_extract(e.meta,'$.projectScoped'),0)=0
    and json_extract(e.tool_call,'$.status')='done'
    and ((json_extract(e.tool_call,'$.toolName')='write_file'
      and json_type(e.tool_call,'$.input.path')='text'
      and json_type(e.tool_call,'$.input.content')='text'
      and json_extract(e.tool_call,'$.resultText') glob 'Wrote [0-9]* lines ([0-9]* bytes) to *.')
    or (json_extract(e.tool_call,'$.toolName')='html_preview'
      and json_type(e.tool_call,'$.htmlPreview.html')='text'
      and json_type(e.tool_call,'$.htmlPreview.sha256')='text'))`

const columns = `e.id, e.created_at, e.conversation_id,
  case when c.kind='dm' then b.name else c.title end as source,
  case when json_extract(e.tool_call,'$.toolName')='html_preview'
    then json_extract(e.tool_call,'$.htmlPreview.name') else json_extract(e.tool_call,'$.input.path') end as filename`

function fileSummary(row: Row): LibraryFile | undefined {
  const name = posix.basename(str(row.filename).replaceAll('\\', '/'))
  const kind = formats.get(posix.extname(name).toLowerCase())
  return kind ? { id: str(row.id), name, kind, source: str(row.source), conversationId: str(row.conversation_id), createdAt: num(row.created_at) } : undefined
}

export function contentLibraryHandlers(db: Db) {
  return {
    'library:files': ({ query, kind, before }: FileQuery): ContentLibraryInvoke['library:files']['res'] => {
      const available = db.prepare(`select ${columns} ${eligible}
        and (e.created_at < ? or (e.created_at = ? and e.id < ?)) order by e.created_at desc,e.id desc`)
      const term = (query ?? '').trim().toLowerCase()
      const at = before?.at ?? Number.MAX_SAFE_INTEGER
      const items: LibraryFile[] = []
      for (const row of available.iterate(at, at, before?.id ?? '')) {
        const file = fileSummary(row)
        if (!file || (kind && file.kind !== kind) || (term && ![file.name, file.source].some(s => s.toLowerCase().includes(term)))) continue
        if (items.length === PAGE_SIZE) {
          const last = items[items.length - 1]!
          return { items, next: { at: last.createdAt, id: last.id } }
        }
        items.push(file)
      }
      return { items }
    },
    'library:read-file': ({ id }: { id: string }) => {
      const snapshot = db.prepare(`select id, created_at, conversation_id, source, filename,
        case when length(cast(body as blob)) <= 2097152 then body end as preview from (
        select ${columns}, case when json_extract(e.tool_call,'$.toolName')='html_preview'
          then json_extract(e.tool_call,'$.htmlPreview.html') else json_extract(e.tool_call,'$.input.content') end as body
        ${eligible} and e.id=?) info`)
      const row = snapshot.get(id)
      const file = row && fileSummary(row)
      if (!row || !file) throw new Error(LIBRARY_FILE_UNAVAILABLE)
      if (row.preview === null) throw new Error('This snapshot is too large to preview. Open the source chat to review the original file action.')
      return { file, body: str(row.preview) }
    }
  }
}
