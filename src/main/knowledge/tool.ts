import { z } from 'zod'
import { defineTool, errorResult, textResult } from '../tools/define'
import { knowledgeChangeSchema, type KnowledgeService } from './service'

export function knowledgeProposalTool(service: KnowledgeService) {
  const tool = defineTool({
    name: 'propose_knowledge', source: 'faibots', defaultPermission: 'always', activityLabel: 'Proposing a knowledge change',
    description: 'Suggest a memory fact, profile memory replacement, or private skill for the owner to review. This only saves a suggestion; it never applies the change. Use existing factId or skillId when proposing an update. The owner accepts or rejects it in the bot’s Review tab.',
    schema: z.object({ change: knowledgeChangeSchema }).strict(),
    async execute(input, ctx) {
      if (ctx.signal.aborted) return errorResult('Suggestion cancelled.')
      try {
        const proposal = service.propose(ctx.bot.id, input.change, ctx.actionId ?? `${ctx.turnId}:${ctx.callId}`, {
          conversationId: ctx.conversation.id, turnId: ctx.turnId,
          ...(ctx.userEntryId && { entryId: ctx.userEntryId })
        })
        return textResult(`Knowledge suggestion ${proposal.id} is ${proposal.status}. It has not been applied by this tool. The owner can review it in the Review tab.`)
      } catch (error) { return errorResult(error instanceof Error ? error.message : String(error)) }
    }
  })
  tool.recovery = { version: 'knowledge-proposal-v1', recover: (input, ctx) => tool.execute(input, ctx) }
  return tool
}
