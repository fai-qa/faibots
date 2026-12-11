import { type WorkflowDraft, type WorkflowStep } from '@shared/workflows'

export const WORKFLOW_TEMPLATES = [
  { id:'delivery', name:'Deliver an approved brief', action:'Use delivery template', description:'Turn meeting notes into a brief, review the wording, and deliver it through a connected app.' },
  { id:'blank', name:'Blank canvas', action:'Start from blank', description:'Choose your steps and connect their inputs.' },
  { id:'brief', name:'Brief to action list', action:'Try brief template', description:'Summarize one brief, extract actions, then review.' },
  { id:'triage', name:'Urgent request triage', action:'Use triage template', description:'Route urgent requests through an owner review.' },
  { id:'handoff', name:'Reviewed handoff', action:'Use handoff template', description:'Turn reviewed notes into a handoff for a colleague.' }
] as const
export type TemplateId = typeof WORKFLOW_TEMPLATES[number]['id']

export function workflowTemplate(id: TemplateId, botId: string): WorkflowDraft {
  const task = (id: string, name: string, prompt: string): Extract<WorkflowStep,{kind:'task'}> => ({ id, name, prompt, kind:'task', botId })
  const review = (id: string, name: string): WorkflowStep => ({ id, name, kind:'review' })
  if (id === 'blank') return { name:'', steps:[] }
  if (id === 'delivery') return { name:'Deliver an approved brief', steps:[
    task('brief','Draft the brief','Turn the supplied notes into a concise brief with a summary, decisions and next actions. Preserve names and figures. Mark missing information clearly.'),
    review('approval','Approve the brief'),
    { ...task('deliver','Deliver the approved brief','Use the selected app action to deliver the approved brief. Keep its wording. Use the destination specified in these instructions or in the approved brief. If the destination is missing or ambiguous, stop and report what is needed. Return the action result.'),
      requiredTool:{ name:'', connection:'' } }
  ] }
  if (id === 'brief') return { name:'Brief to action list', steps:[
    task('summary','Summarize the brief','Summarize the supplied brief in three bullet points. Preserve its facts and figures.'),
    { ...task('actions','Extract actions','Extract decisions, owners and due dates from the supplied brief. Mark missing details as unknown.'), source:'input' },
    review('review','Review the action list')
  ] }
  if (id === 'triage') return {name:'Urgent request triage', steps:[
    {id:'priority',name:'Contains “urgent”?',kind:'condition',contains:'urgent',otherwise:'draft'},
    review('review','Review urgent request'),
    task('draft','Draft a response','Draft a concise response to the request. Distinguish confirmed details from open questions.')
  ]}
  return {name:'Reviewed handoff',steps:[
    task('notes','Organize the notes','Organize the notes into context, decisions and outstanding questions. Preserve source details.'),
    review('review','Approve the notes'),
    task('handoff','Write the handoff','Turn the reviewed notes into a concise handoff with a next action and owner for each item. Mark unknowns clearly.')
  ]}
}
