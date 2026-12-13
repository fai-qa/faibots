import { useEffect, useState } from 'react'
import { workflowIsActive, type WorkflowRun, type WorkflowRunSummary } from '@shared/workflows'
import { invoke, on } from '../../lib/bridge'

/** A prior receipt may be open while a newer run needs a decision. Track each independently. */
export function useWorkflowResult(workflowId?: string, selectedRun?: string) {
  const [state, setState] = useState<{result?:WorkflowRun; active?:WorkflowRunSummary}>({})
  useEffect(() => {
    if (!workflowId) return
    const id = workflowId
    let alive = true
    let generation = 0
    let timer: number | undefined
    async function refresh() {
      const request = ++generation
      window.clearTimeout(timer)
      try {
        const recent = await invoke('workflows:runs', {id})
        const active = recent.find(entry => workflowIsActive(entry.status))
        const selected = selectedRun ? recent.find(entry => entry.id === selectedRun) : recent[0]
        const result = selected ? await invoke('workflows:run',{runId:selected.id}) : undefined
        if (!alive || request !== generation) return
        setState({result, active})
        if (active && active.status !== 'waiting') timer = window.setTimeout(refresh, 1000)
      } catch {
        if (alive && request === generation) setState({})
      }
    }
    const unsubscribe = on('workflows:runs-changed', () => void refresh())
    void refresh()
    return () => { alive = false; window.clearTimeout(timer); unsubscribe() }
  }, [workflowId, selectedRun])
  return {
    result: state.result?.workflowId === workflowId && (!selectedRun || state.result?.id === selectedRun) ? state.result : undefined,
    activeRun: state.active?.workflowId === workflowId ? state.active : undefined
  }
}
