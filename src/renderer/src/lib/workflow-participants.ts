import type { AppSettings, Bot, ProviderConfig, McpServerConfig } from '@shared/domain'
import type { WorkflowStep } from '@shared/workflows'
import { requiredPath, workflowToolIssue } from '@shared/workflow-access'
import { availabilityIssue } from '@shared/bot-availability'
import { modelSetupIssue } from './providers'

interface WorkflowContext {
  bots: Map<string, Bot>
  providers: ProviderConfig[]
  settings: AppSettings | null
  connections: readonly { server: McpServerConfig }[]
}

// Use the same local checks in the run review, marketplace and both command pickers.
// A task on a conditional branch can be unavailable without blocking the whole run.
export function workflowParticipants(steps: WorkflowStep[], { bots, providers, settings, connections }: WorkflowContext) {
  const required = requiredPath(steps)
  return steps.flatMap(step => {
    if (step.kind !== 'task') return []
    const bot = bots.get(step.botId)
    const provider = providers.find(item => item.id === bot?.model.providerId)
    const tool = step.requiredTool
    const issue = availabilityIssue(bot) ?? modelSetupIssue(bot?.model, providers)?.message ??
      (bot && tool && workflowToolIssue(tool, bot, settings, connections))
    const model = bot?.model.modelId || provider?.defaultModelId
    const route = [model, provider?.label].filter(Boolean).join(' · ')
    return [{ step, bot, route, tool, issue, mandatory: required.has(step.id) }]
  })
}

export function workflowSetupIssue(steps: WorkflowStep[], context: WorkflowContext) {
  return workflowParticipants(steps, context).find(p => p.mandatory && p.issue)?.issue
}
