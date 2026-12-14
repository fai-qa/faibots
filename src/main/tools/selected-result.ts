import type { ToolContext, ToolResult } from '../contracts'
import { errorResult } from './define'

type Selection = Pick<ToolContext, 'selectedResultAvailable' | 'projectScoped' | 'grantsCurrent' | 'workspaceCurrent'>
export const WORKSPACE_CHANGED = 'The bot folder changed or is unavailable. Check the workspace in Settings and try again.'

/** A read or another tool in the same batch may have outlived the selection. */
export function turnAccessIssue(ctx: Selection): string | undefined {
  if (ctx.workspaceCurrent && !ctx.workspaceCurrent()) return WORKSPACE_CHANGED
  try {
    if ((!ctx.selectedResultAvailable || ctx.selectedResultAvailable()) &&
        (!ctx.projectScoped || !ctx.grantsCurrent || ctx.grantsCurrent())) return
  } catch { /* Withhold results if access cannot be confirmed. */ }
  return 'The selected project result is unavailable.'
}

/** Do not release a late result to an external engine, even on a tool error. */
export function checkSelectedOutput(ctx: Selection, result: ToolResult): ToolResult {
  const issue = turnAccessIssue(ctx)
  return issue ? errorResult(issue) : result
}
