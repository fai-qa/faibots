import type { ToolContext, ToolResult } from '../contracts'
import { errorResult } from './define'

type Selection = Pick<ToolContext, 'selectedResultAvailable' | 'projectScoped' | 'grantsCurrent'>

/** A read or another tool in the same batch may have outlived the selection. */
export function selectionAvailable(ctx: Selection): boolean {
  try {
    if (ctx.selectedResultAvailable && !ctx.selectedResultAvailable()) return false
    return !ctx.projectScoped || !ctx.grantsCurrent || ctx.grantsCurrent()
  }
  catch { return false }
}

/** Do not release a late result to an external engine, even on a tool error. */
export function checkSelectedOutput(ctx: Selection, result: ToolResult): ToolResult {
  return selectionAvailable(ctx) ? result : errorResult('The selected project result is unavailable.')
}
