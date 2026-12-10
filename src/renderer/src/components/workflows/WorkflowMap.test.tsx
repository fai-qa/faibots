import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { WorkflowStep } from '@shared/workflows'
import { WorkflowMap } from './WorkflowMap'

it('describes directed gates, branches and separately selected inputs without reporting runtime costs', () => {
  const steps: WorkflowStep[] = [
    { kind: 'condition', id: 'input', name: 'Urgent request?', contains: 'urgent', otherwise: 'review' },
    { kind: 'task', id: 'prepare', name: 'Prepare response', botId: 'editor', prompt: 'Draft the response.', source: 'input' },
    { kind: 'review', id: 'review', name: 'Review response' }
  ]
  const markup = renderToStaticMarkup(<WorkflowMap steps={steps} />)
  expect(markup).toContain('Run input → Urgent request?')
  expect(markup).toContain('Urgent request? → Prepare response (Match)')
  expect(markup).toContain('Urgent request? → Review response (No match)')
  expect(markup).toContain('Run input → Prepare response (Run input)')
  expect(markup).toContain('Prepare response → Review response')
  expect(markup).not.toContain('calls/min')
  expect(markup).not.toContain('$0.00')
})
