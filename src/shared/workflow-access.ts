import type { AppSettings, Bot, McpServerConfig } from './domain'
import type { WorkflowStep, WorkflowToolRequirement } from './workflows'
import { CONNECTOR_DEFAULT_PERMISSION, resolveToolAccess } from './permission-presets'

/** Paths in saved workflows only go forward. A conditional step must not make
 * an unrelated branch a prerequisite. Shared successors still apply. */
export function requiredPath(steps: WorkflowStep[], from = 0): ReadonlySet<string> {
  const required: Set<string>[] = []
  for (let i = steps.length - 1; i >= from; i--) {
    const step = steps[i]!
    const after = (id: string | null | undefined) => {
      const index = id === undefined ? i + 1 : id === null ? -1 : steps.findIndex(s => s.id === id)
      return required[index] ?? new Set<string>()
    }
    const next = after(step.next)
    const alternate = step.kind === 'condition' ? after(step.otherwise) : next
    required[i] = new Set([step.id, ...[...next].filter(id => alternate.has(id))])
  }
  return required[from] ?? new Set()
}

/** Known local blockers only. Never connect to check availability. */
export function workflowToolIssue(tool: WorkflowToolRequirement, bot: Bot, settings: AppSettings | null,
  connections: readonly { server: McpServerConfig }[]): string | undefined {
  const binding = tool.binding
  if (!binding) return 'Bind the required tool in Connected tools before running.'
  const connection = connections.find(row => row.server.id === binding.serverId)?.server
  if (!connection?.enabled || connection.disabledTools.includes(tool.name)) {
    return `The required connection for ${tool.name} is unavailable. Reconnect or rebind it in the workflow editor.`
  }
  if (!settings || (bot.mcpServerIds !== 'all' && !bot.mcpServerIds.includes(binding.serverId)) ||
    resolveToolAccess(settings, bot, binding.toolKey, CONNECTOR_DEFAULT_PERMISSION).mode === 'never') {
    return `${bot.name} does not have permission to use ${tool.name}. Review the bot’s connection access.`
  }
}
