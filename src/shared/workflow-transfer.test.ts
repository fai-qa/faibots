import { describe, expect, it } from 'vitest'
import { decodeWorkflow, encodeWorkflow, WORKFLOW_FILE_MAX } from './workflow-transfer'
import { workflowTemplate, WORKFLOW_TEMPLATES } from '../renderer/src/components/workflows/templates'
import { validateWorkflow } from './workflows'

describe('workflow templates and portable definitions', () => {
  it('starts blank or opens executable templates, requiring an actual local action for delivery', () => {
    expect(workflowTemplate('blank','primary').steps).toEqual([])
    for (const template of WORKFLOW_TEMPLATES.filter(t => t.id !== 'blank')) {
      const draft = workflowTemplate(template.id,'primary')
      if (template.id === 'delivery') {
        expect(() => validateWorkflow(draft)).toThrow('Required tool')
        expect(draft.steps[2]).toMatchObject({kind:'task',requiredTool:{name:'',connection:''}})
        const action = draft.steps[2]!
        if (action.kind !== 'task') throw Error('Expected a delivery action')
        action.requiredTool = { name:'deliver_brief', connection:'Test documents', binding:{serverId:'test-docs',toolKey:'mcp__test__'+'12'.repeat(16)} }
        const file = encodeWorkflow(draft,[{id:'primary',handle:'reviewer'}])
        expect(file).not.toContain('test-docs')
        const imported = decodeWorkflow(file,[{id:'new-bot',handle:'reviewer'}])
        expect(imported.steps[2]).toMatchObject({kind:'task',botId:'new-bot',requiredTool:{name:'deliver_brief',connection:'Test documents'}})
        expect(imported.steps[2]).not.toHaveProperty('requiredTool.binding')
      }
      expect(validateWorkflow(draft).steps).toHaveLength(3)
    }
    expect(workflowTemplate('triage','primary').steps[0]).toMatchObject({otherwise:'draft',kind:'condition'})
    expect(workflowTemplate('brief','primary').steps[1]).toMatchObject({source:'input'})
  })
  it('round-trips references and bot handles without workspace identities or history', () => {
    const source = workflowTemplate('triage','private-bot-id')
    const json = encodeWorkflow({...source,id:'private-workflow-id',revision:45},[{id:'private-bot-id',handle:'dispatch'}])
    expect(json).not.toMatch(/private-(bot|workflow)-id|revision|receipts|conversationId/)
    const copy = decodeWorkflow(json,[{id:'local-bot-id',handle:'dispatch'}])
    expect(copy.steps[0]).toMatchObject({kind:'condition',otherwise:'step-3'})
    expect(copy.steps[2]).toMatchObject({botId:'local-bot-id'})
    expect(validateWorkflow(copy)).toEqual(copy)
    expect(copy).not.toHaveProperty('id')
    const unknown = decodeWorkflow(json,[])
    expect(unknown.steps[2]).toMatchObject({botId:''})
    expect(()=>validateWorkflow(unknown)).toThrow('Bot')
  })
  it('exports explicit flow paths with portable ids and refuses to silently downgrade them', () => {
    const draft = workflowTemplate('triage','desk')
    draft.steps[0]!.next = 'draft'
    draft.steps[1]!.next = null
    const bots = [{id:'desk',handle:'desk'}]
    const file = encodeWorkflow(draft,bots)
    const portable = JSON.parse(file)
    expect(portable.version).toBe(3)
    expect(decodeWorkflow(file,bots).steps).toMatchObject([{next:'step-3',otherwise:'step-3'},{next:null},{}])
    expect(() => decodeWorkflow(JSON.stringify({...portable,version:2}),bots)).toThrow(/version 3/)
    for (const next of ['step-1','unknown','']) {
      portable.steps[1].next = next
      expect(() => decodeWorkflow(JSON.stringify(portable),bots)).toThrow()
    }
  })
  it('validates numeric format version, data bounds, forward references and unknown step kinds', () => {
    const envelope = {format:'faibots-workflow',version:1,name:'Test',steps:[{id:'a',name:'Gate',kind:'condition',contains:'$',otherwise:'a'}]}
    expect(()=>decodeWorkflow('1'.repeat(WORKFLOW_FILE_MAX+1),[])).toThrow('512 KB')
    expect(()=>decodeWorkflow('{',[])).toThrow('valid JSON')
    expect(()=>decodeWorkflow(JSON.stringify({...envelope,version:4}),[])).toThrow('version 1, 2 or 3')
    expect(()=>decodeWorkflow(JSON.stringify(envelope),[])).toThrow('later step')
    expect(()=>decodeWorkflow(JSON.stringify({...envelope,steps:[{id:'a',name:'Run',kind:'shell'}]}),[])).toThrow('Unrecognized')
  })
})
