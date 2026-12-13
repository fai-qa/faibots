import { expect, it } from 'vitest'
import type { WorkflowRun, WorkflowStep } from '@shared/workflows'
import { recordedInput } from './run-input'

const task = (id: string): Extract<WorkflowStep,{kind:'task'}> => ({id, name:id, kind:'task', botId:'desk', prompt:'Check'})
const run: WorkflowRun = {
  id:'before', workflowId:'dispatch', name:'Dispatch', revision:1, status:'completed', startedAt:1, updatedAt:2,
  steps:[task('first'), task('skipped'), {id:'gate',name:'Approve',kind:'review'}, {...task('last'), source:{stepId:'first'}}],
  receipts:[{status:'done',output:'recorded result'}, {status:'skipped'}, {status:'done'}, {status:'done',output:'final answer'}],
  cursor:4, input:'original brief', output:'final answer'
}

it('reconstructs selected-source and latest executed inputs from the captured revision', () => {
  expect(recordedInput(run)).toBe('original brief')
  expect(recordedInput(run,'first')).toBe('original brief')
  expect(recordedInput(run,'gate')).toBe('recorded result')
  expect(recordedInput(run,'last')).toBe('recorded result')
  expect(recordedInput(run,'skipped')).toBeUndefined()
  expect(recordedInput(run,'new-step')).toBeUndefined()
  expect(recordedInput({...run,receipts:[{status:'done',output:''},...run.receipts.slice(1)]},'last')).toBe('')
})

it('keeps a sample from an isolated test confined to the step that received it', () => {
  const testRun = {...run, testStepId:'last',input:'sample supplied by the operator'}
  expect(recordedInput(testRun,'last')).toBe(testRun.input)
  expect(recordedInput(testRun,'first')).toBeUndefined()
  expect(recordedInput(testRun)).toBeUndefined()
})
