import { useState } from 'react'
import { Download, FileUp } from 'lucide-react'
import type { Bot } from '@shared/domain'
import type { Workflow, WorkflowDraft } from '@shared/workflows'
import { decodeWorkflow, encodeWorkflow, WORKFLOW_FILE_MAX } from '@shared/workflow-transfer'
import { Button } from '../ui/Button'
import { Dialog } from '../ui/Dialog'
import { Field, TextArea } from '../ui/Field'

export function WorkflowTransfer({ workflow, bots, review, close }: {
  workflow?:Workflow; bots:Bot[]; review:(draft:WorkflowDraft)=>void; close:()=>void
}) {
  const [text, setText] = useState(() => workflow ? encodeWorkflow(workflow,bots) : '')
  const [error, setError] = useState('')
  async function read(file?: File) {
    if (!file) return
    if (file.size > WORKFLOW_FILE_MAX) { setText(''); setError('Choose a workflow JSON file under 512 KB.'); return }
    try { setText(await file.text()); setError('') }
    catch { setError('This file could not be read.') }
  }
  function next() {
    if (workflow) {
      const url = URL.createObjectURL(new Blob([text],{type:'application/json'}))
      const a = document.createElement('a')
      a.href=url; a.download=(workflow.name.replace(/[^a-z0-9_-]/gi,'-').slice(0,70) || 'workflow') + '.faibots-workflow.json'
      a.click(); setTimeout(()=>URL.revokeObjectURL(url),1000); close()
    } else {
      try { review(decodeWorkflow(text,bots)) }
      catch(err) { setError(err instanceof Error ? err.message : String(err)) }
    }
  }
  return <Dialog title={workflow?'Export workflow':'Import workflow'} onClose={close} width={620}
    footer={<><Button onClick={close}>Cancel</Button><Button variant="primary" icon={workflow?Download:FileUp} disabled={!text.trim()} onClick={next}>{workflow?'Download JSON':'Review workflow'}</Button></>}>
    <div className="space-y-3">
      {workflow ? <p className="text-[13px] text-fg-2">The file includes the instructions below, step connections and bot handles. Run history stays in this workspace.</p> :
        <Field label="Workflow file"><input type="file" accept=".json,application/json" onChange={e=>void read(e.target.files?.[0])} /></Field>}
      <Field label="Workflow JSON"><TextArea mono rows={9} value={text} readOnly={!!workflow} maxLength={WORKFLOW_FILE_MAX} onChange={e=>{setText(e.target.value);setError('')}} /></Field>
      {!workflow && <p className="text-[12px] text-fg-3">Review the instructions and assign your bots before saving. Rebind any required tools before running.</p>}
      {error && <p className="text-[13px] text-danger-fg" role="alert">{error}</p>}
    </div>
  </Dialog>
}
