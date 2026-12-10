import { describe, expect, it } from 'vitest'
import { decodeWorkflow, encodeWorkflow, WORKFLOW_FILE_MAX } from './workflow-transfer'
import { workflowTemplate, WORKFLOW_TEMPLATES } from '../renderer/src/components/workflows/templates'
import { validateWorkflow } from './workflows'

describe('workflow templates and portable definitions', () => {
  it('starts truly blank or opens three different valid templates with real connections', () => {
    expect(workflowTemplate('blank','primary').steps).toEqual([])
    for (const template of WORKFLOW_TEMPLATES.filter(t => t.id !== 'blank')) {
      expect(validateWorkflow(workflowTemplate(template.id,'primary')).steps).toHaveLength(3)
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
  it('validates numeric format version, data bounds, forward references and unknown step kinds', () => {
    const envelope = {format:'faibots-workflow',version:1,name:'Test',steps:[{id:'a',name:'Gate',kind:'condition',contains:'$',otherwise:'a'}]}
    expect(()=>decodeWorkflow('1'.repeat(WORKFLOW_FILE_MAX+1),[])).toThrow('512 KB')
    expect(()=>decodeWorkflow('{',[])).toThrow('valid JSON')
    expect(()=>decodeWorkflow(JSON.stringify({...envelope,version:2}),[])).toThrow('version 1')
    expect(()=>decodeWorkflow(JSON.stringify(envelope),[])).toThrow('later step')
    expect(()=>decodeWorkflow(JSON.stringify({...envelope,steps:[{id:'a',name:'Run',kind:'shell'}]}),[])).toThrow('Unrecognized')
  })
})
