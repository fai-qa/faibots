import { useEffect, useRef, useState } from 'react'
import type { ExportDocument } from '@shared/export-document'
import { errorMessage } from '../../lib/bridge'
import { plural } from '../../lib/format'
import { newFiles } from '../../lib/output-options'
import type { FileFormat } from '../../lib/office/download'
import { useUi } from '../../store/ui'
import { Button } from './Button'
import { Dialog } from './Dialog'
import { ExportButtons } from './ExportButtons'
import { Field, TextArea } from './Field'

const example = {
  table: 'City,Planned,Delivered\nDoha,200,196\nLusail,100,100',
  text: '# Delivery review\n\n## Results\n\nDoha delivered 196 of 200 orders.\n\n## Next steps\n\n- Check the four missing orders.\n- Confirm the new delivery dates.'
}

// Show only the inert, checked content that will reach the file writers.
// No HTML, link resolution, chat lookup or file access during review.
function Contents({ doc }: { doc: ExportDocument }) {
  return <div className="selectable max-h-[42vh] space-y-3 overflow-auto rounded-control border border-line bg-pane p-4 text-ui"
    tabIndex={0} role="region" aria-label="File contents">
    <h3 className="break-words font-semibold" dir="auto">{doc.title}</h3>
    {doc.sections.map((section, i) => <section key={i} className="space-y-2">
      {section.heading && <h4 className="break-words font-medium" dir="auto">{section.heading}</h4>}
      {section.blocks.map((block, j) => block.kind === 'paragraph'
        ? <p key={j} className="whitespace-pre-wrap break-words" dir="auto">{block.runs.map(run => run.text).join('')}</p>
        : block.kind === 'table' && <table key={j} className="w-full border-collapse text-start">
          <caption className="pb-2 text-start text-xs text-fg-2">
            {plural(block.rows.length - 1, 'data row')} · {plural(block.rows[0]?.length ?? 0, 'column')}
          </caption>
          <tbody>{block.rows.map((row, r) => <tr key={r}>{row.map((cell, c) => {
            const Tag = r === 0 ? 'th' : 'td'
            return <Tag key={c} dir="auto" className="max-w-80 whitespace-pre-wrap break-words border border-line px-2 py-1.5 text-start">{cell}</Tag>
          })}</tr>)}</tbody>
        </table>)}
    </section>)}
  </div>
}

function NewFileDialog({ format }: { format: FileFormat }) {
  const table = format === 'xlsx'
  const [draft, setDraft] = useState('')
  const [review, setReview] = useState<ExportDocument>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [discard, setDiscard] = useState(false)
  const dirty = useRef(false)
  const body = useRef<HTMLDivElement>(null)
  const title = newFiles.find(file => file.format === format)!.title
  const close = () => useUi.setState({ newFile: undefined })
  const requestClose = () => dirty.current ? setDiscard(true) : close()
  useEffect(() => {
    // The download buttons unmount to cancel pending saves during confirmation.
    // Keep focus in the active dialog even when a preview finishes in the meantime.
    if (discard) return
    body.current?.querySelector<HTMLElement>(review ? '[role="region"]' : 'textarea')?.focus()
  }, [review, discard])

  async function prepare() {
    if (busy || !draft.trim()) return
    setBusy(true)
    try {
      const { fromPastedTable, fromMarkdown } = await import('../../lib/office/content')
      setReview(table ? fromPastedTable(draft) : fromMarkdown(draft))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return <>
    <Dialog title={'New ' + title} width={690} onClose={requestClose}
      description={review ? 'Check the contents for private details. Automatic masking can miss passwords and keys. Layout varies by format.' :
        'Only what you enter here goes into the file. This draft stays in this window and clears when closed.'}>
      <div ref={body} className="space-y-4">
        {review ? <>
          <Contents doc={review} />
          <Button size="sm" onClick={() => setReview(undefined)}>Edit draft</Button>
          {!discard && <ExportButtons source={() => review} preferred={format} />}
        </> : <>
          <Field label={table ? 'Table with column names' : 'File text'}
            hint={table ? 'Paste cells or comma-separated rows. Use distinct names for at least two columns. Formulas stay as text.' :
              format === 'pptx' ? 'Start a line with ## and a space for a new slide heading. Longer sections may span several slides.' :
                'Start with # and a space for a title. Use ## for section headings.'}>
            <TextArea rows={10} dir="auto" mono={table} spellCheck={!table}
              aria-label={table ? 'Table with column names' : 'File text'} readOnly={busy} value={draft}
              onChange={event => {
                dirty.current = !!event.target.value
                setDraft(event.target.value)
                setError('')
              }} />
          </Field>
          {error && <p role="alert" className="text-ui text-danger-fg">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            {!draft && <Button onClick={() => {
              setDraft(example[table ? 'table' : 'text'])
              body.current?.querySelector('textarea')?.focus()
            }}>Use example</Button>}
            <Button variant="primary" disabled={busy || !draft.trim()} onClick={() => void prepare()}>
              {busy ? 'Preparing…' : 'Review contents'}
            </Button>
          </div>
        </>}
      </div>
    </Dialog>
    {discard && <Dialog title="Discard this file draft?"
      onClose={() => setDiscard(false)} footer={<>
        <Button data-autofocus onClick={() => setDiscard(false)}>Keep editing</Button>
        <Button variant="danger" onClick={close}>Discard draft</Button>
      </>}>
      <p className="text-ui text-fg-2">Closing clears the text you entered. Downloaded files stay on your computer.</p>
    </Dialog>}
  </>
}

export function NewFileDialogHost() {
  const format = useUi(state => state.newFile)
  return format && <NewFileDialog key={format} format={format} />
}
