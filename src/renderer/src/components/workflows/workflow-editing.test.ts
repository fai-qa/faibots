import { describe, expect, it } from 'vitest'
import { validateWorkflow, type WorkflowStep } from '@shared/workflows'
import { connectSteps, incompleteStep, insertConnectedStep, makeStep, moveStep, removeStep } from './workflow-editing'

const first: WorkflowStep = { kind: 'task', id: 'first', name: 'Triage', botId: 'bot', prompt: 'Summarize.' }
const branch: WorkflowStep = { kind: 'condition', id: 'branch', name: 'Priority', contains: 'urgent', otherwise: null }
const review: WorkflowStep = { kind: 'review', id: 'review', name: 'Review it' }
const last: WorkflowStep = { kind: 'task', id: 'last', name: 'Draft response', botId: 'bot', prompt: 'Draft.' }
const sequence = [first, branch, review, last]

function visited(steps: WorkflowStep[], matches: string[]) {
  const path: string[] = []
  let index = 0
  while (index < steps.length) {
    const current = steps[index]!
    if (path.includes(current.id)) throw new Error('Cycle in workflow')
    path.push(current.id)
    const route = current.kind === 'condition' && !matches.includes(current.id) ? current.otherwise : current.next
    index = route === undefined ? index + 1 : route === null ? steps.length : steps.findIndex(item => item.id === route)
    if (index < 0) throw new Error('Missing destination')
  }
  return path
}

describe('workflow canvas edits', () => {
  it('inserts at Start and keeps an existing explicit Finish or forward jump after the new step', () => {
    const added = makeStep('review', '', 'added')
    const starting = insertConnectedStep(sequence, { kind:'next' }, added)
    expect(visited(starting, [branch.id])).toEqual(['added','first','branch','review','last'])
    const jump = connectSteps(sequence, { kind:'next', from:first.id, to:last.id })
    const split = insertConnectedStep(jump, { kind:'next', stepId:first.id }, added)
    expect(visited(split, [])).toEqual(['first','added','last'])
    expect(split[1]).toMatchObject({ id:'added', next:last.id })
    const finish = connectSteps(sequence, { kind:'next', from:first.id, to:null })
    expect(visited(insertConnectedStep(finish, {kind:'next',stepId:first.id}, added), [])).toEqual(['first','added'])
    expect(visited(jump, [])).toEqual(['first','last'])
  })

  it('adds only to Match while preserving the old no-match route even when the two paths shared their target', () => {
    const before = connectSteps(sequence, { kind:'otherwise', from:branch.id, to:review.id })
    const after = insertConnectedStep(before, {kind:'next',stepId:branch.id}, makeStep('review', '', 'added'))
    expect(visited(after, [branch.id])).toEqual(['first','branch','added','review','last'])
    expect(visited(after, [])).toEqual(visited(before, []))
    expect(validateWorkflow({name:'Dispatch',steps:after}).steps).toEqual(after)
  })

  it.each([null, review.id, last.id])('splits only the Otherwise edge to %s, keeping shared successors and Finish intact', destination => {
    const before = connectSteps(sequence, {kind:'otherwise',from:branch.id,to:destination})
    const after = insertConnectedStep(before, {kind:'otherwise',stepId:branch.id}, makeStep('review', '', 'alternate'))
    expect(visited(after, [branch.id])).toEqual(visited(before, [branch.id]))
    expect(visited(after, [])).toEqual(['first','branch','alternate',...visited(before, []).slice(2)])
    expect(validateWorkflow({name:'Dispatch',steps:after}).steps).toEqual(after)
  })

  it('preserves other explicit edges and protects every incoming path when deleting or moving steps', () => {
    const other: WorkflowStep = { id:'other',kind:'condition',name:'Other',contains:'x',otherwise:last.id }
    const before = connectSteps([other, ...sequence], {kind:'otherwise',from:branch.id,to:last.id})
    const after = insertConnectedStep(before, {kind:'otherwise',stepId:branch.id}, makeStep('review', '', 'alternate'))
    expect(visited(after, [])).toEqual(['other','last'])
    expect(visited(after, ['other'])).toEqual(['other','first','branch','alternate','last'])
    expect(visited(after, ['other',branch.id])).toEqual(['other','first','branch','review','last'])
    expect(() => removeStep(after, last.id)).toThrow(/Change the/)
    expect(() => connectSteps(after, {kind:'next',from:last.id,to:'other'})).toThrow('Draft response')
    const required = connectSteps(sequence, {kind:'next',from:first.id,to:review.id})
    expect(() => removeStep(required, review.id)).toThrow('next step for “Triage”')
    expect(() => moveStep(required, 2, -2)).toThrow('next step for “Triage”')
    expect(() => insertConnectedStep(sequence, {kind:'otherwise',stepId:first.id}, makeStep('review', '', 'new'))).toThrow('Choose a condition')
  })
  it('stores selected data and no-match wiring in the executable draft without changing display order', () => {
    const routed = connectSteps(sequence, { kind: 'otherwise', from: branch.id, to: last.id })
    const connected = connectSteps(routed, { kind: 'input', from: { stepId: first.id }, to: last.id })
    const saved = validateWorkflow({ name: 'Dispatch', steps: connected })
    expect(saved.steps.map(step => step.id)).toEqual(sequence.map(step => step.id))
    expect(saved.steps[1]).toMatchObject({ otherwise: last.id })
    expect(saved.steps[3]).toMatchObject({ source: { stepId: first.id } })
    expect(connectSteps(connected, { kind: 'otherwise', from: branch.id, to: null })[1]).toMatchObject({ otherwise: null })
    expect(connectSteps(connected, { kind: 'input', from: 'input', to: last.id })[3]).toMatchObject({ source: 'input' })
    expect(branch.otherwise).toBeNull()
  })
  it('preserves the original graph when deletion or reorder would break a data dependency', () => {
    const connected = connectSteps(sequence, { kind: 'input', from: { stepId: first.id }, to: last.id })
    expect(() => removeStep(connected, first.id)).toThrow('Draft response')
    expect(() => moveStep(connected, 3, -3)).toThrow('Draft response')
    expect(moveStep(connected, 3, -1).map(step => step.id)).toEqual(['first','branch','last','review'])
    expect(removeStep(connected, review.id).map(step => step.id)).toEqual(['first','branch','last'])
    expect(connected).toHaveLength(4)
  })
  it('preserves a branch destination across edits and refuses backward branches', () => {
    const routed = connectSteps(sequence, { kind: 'otherwise', from: branch.id, to: review.id })
    expect(() => removeStep(routed, review.id)).toThrow('Priority')
    expect(() => moveStep(routed, 2, -1)).toThrow('Priority')
    expect(() => connectSteps(sequence, { kind: 'otherwise', from: branch.id, to: first.id })).toThrow('Priority')
    expect(() => connectSteps(sequence, { kind: 'input', from: { stepId: review.id }, to: last.id })).toThrow('Draft response')
  })
  it('reports the field the selected step needs and requires a real bot and action', () => {
    const app = makeStep('app', '', 'lookup')
    const draft = { name: 'Look up a shipment', steps: [app] }
    expect(incompleteStep(draft, [])).toEqual({ id: app.id, error: 'Choose an available bot to run this step.' })
    if (app.kind !== 'task') throw Error('Missing bot task')
    app.botId = 'bot'
    expect(incompleteStep(draft, ['bot'])?.error).toContain('connected app')
    app.requiredTool = { name: 'lookup', connection: 'Shipping', binding: { serverId: 'shipping', toolKey: 'mcp__shipping__' + 'ab'.repeat(16) } }
    expect(incompleteStep(draft, ['bot'])?.error).toContain('Instructions')
    app.prompt = 'Use the shipment number.'
    expect(incompleteStep(draft, ['bot'])).toBeUndefined()
    expect(validateWorkflow(draft).steps[0]).toMatchObject({ requiredTool: app.requiredTool })
    expect(incompleteStep(draft, ['different-bot'])?.error).toContain('available bot')
    expect(incompleteStep({ name: 'Approve', steps: [makeStep('review', '', 'review')] }, [])).toBeUndefined()
  })
})
