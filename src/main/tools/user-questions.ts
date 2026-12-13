import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { Conversation, Entry } from '@shared/domain'
import { MAX_QUESTION_ANSWER, type QuestionResponse, type UserQuestion } from '@shared/user-questions'
import type { EventBus, ToolContext, ToolResult } from '../contracts'
import type { PlatformStore } from '../store'
import { transaction } from '../store/db'
import { defineTool, textResult } from './define'

type QuestionEvent = { ctx: ToolContext; state: 'pending' | 'closed' }
type Reply = { status: 'answered'; answer: string } | { status: 'dismissed' | 'interrupted' }

const responseSchema = z.discriminatedUnion('action', [
  z.object({ questionId: z.string().uuid(), action: z.literal('answer'), text: z.string().trim().min(1).max(MAX_QUESTION_ANSWER) }),
  z.object({ questionId: z.string().uuid(), action: z.literal('dismiss') })
])

export function createUserQuestions(store: PlatformStore, bus: EventBus, redact: (text: string) => string) {
  const pending = new Map<string, { turnId: string; settle(reply: Reply): void }>()
  const listeners = new Set<(event: QuestionEvent) => void>()

  // There is no model invocation to resume after the process exits.
  store.db.prepare(`update entries set meta=json_set(meta,'$.userQuestion.status','interrupted'), updated_at=?
    where json_extract(meta,'$.userQuestion.status')='pending'`).run(Date.now())

  function destinations(conversation: Conversation): string[] {
    let root: Conversation | undefined = conversation
    const seen = new Set<string>()
    while (root?.kind === 'exchange' && root.origin && !seen.has(root.id)) {
      seen.add(root.id)
      root = store.conversations.get(root.origin.conversationId)
    }
    return root && root.kind !== 'exchange' && root.id !== conversation.id ? [conversation.id, root.id] : [conversation.id]
  }

  const tool = defineTool({
    name: 'ask_user', source: 'faibots', defaultPermission: 'always', activityLabel: 'Asking a question',
    description: 'Ask the person in this chat a consequential question and wait for their answer in this turn. Supply suggested choices when helpful. They can also type a different answer or dismiss the question. Treat a dismissed or interrupted question as unanswered. Answers do not grant tool permissions.',
    schema: z.object({
      question: z.string().trim().min(1).max(1000),
      options: z.array(z.string().trim().min(1).max(140)).max(6).optional()
    }),
    summarize: ({ question }) => question,
    isAvailable: ctx => ctx.interactive !== false,
    async execute({ question, options = [] }, ctx) {
      if (ctx.signal.aborted) return textResult(JSON.stringify({ status: 'interrupted' }))
      const id = randomUUID()
      const info: UserQuestion = { id, options: [...new Set(options.map(option => redact(option)))], status: 'pending' }
      const scope = ctx.projectScoped ? { projectScoped: true } : {}
      const cards = transaction(store.db, () => destinations(ctx.conversation).map(conversationId => store.entries.append({
        conversationId, author: { kind: 'bot', botId: ctx.bot.id }, kind: 'message', text: redact(question),
        meta: { turnId: ctx.turnId, userQuestion: info, ...scope }, attachments: [], mentions: [], mentionsEveryone: false, isStreaming: false
      })))
      return new Promise<ToolResult>((resolve) => {
        const onAbort = () => settle({ status: 'interrupted' })
        function settle(reply: Reply) {
          if (!pending.has(id)) return
          if (ctx.signal.aborted || (ctx.selectedResultAvailable && !ctx.selectedResultAvailable())) reply = { status: 'interrupted' }
          const changed = transaction(store.db, () => {
            const entries: Entry[] = []
            for (const card of cards) {
              const current = store.entries.get(card.id)
              if (current?.meta?.userQuestion?.status !== 'pending') continue
              entries.push(store.entries.update(card.id, { meta: { ...current.meta, userQuestion: { ...info, status: reply.status } } }))
              if (reply.status === 'answered') entries.push(store.entries.append({
                conversationId: card.conversationId, author: { kind: 'user' }, kind: 'message', text: reply.answer,
                replyToId: card.id, ...(ctx.projectScoped && { meta: scope }), attachments: [], mentions: [], mentionsEveryone: false, isStreaming: false
              }))
            }
            return entries
          })
          pending.delete(id)
          ctx.signal.removeEventListener('abort', onAbort)
          for (const listener of listeners) listener({ state: 'closed', ctx })
          for (const entry of changed) bus.emit('conv:entry', { entry })
          resolve(textResult(JSON.stringify(changed.length ? reply : { status: 'interrupted' })))
        }
        pending.set(id, { turnId: ctx.turnId, settle })
        ctx.signal.addEventListener('abort', onAbort, { once: true })
        for (const listener of listeners) listener({ state: 'pending', ctx })
        for (const entry of cards) bus.emit('conv:entry', { entry })
      })
    }
  })

  return {
    tool,
    respond(request: QuestionResponse) {
      const data = responseSchema.parse(request)
      const item = pending.get(data.questionId)
      if (!item) throw new Error('This question is already closed.')
      item.settle(data.action === 'answer' ? { status: 'answered', answer: data.text } : { status: 'dismissed' })
    },
    interruptTurn(turnId: string) {
      for (const item of pending.values()) if (item.turnId === turnId) item.settle({ status: 'interrupted' })
    },
    subscribe(listener: (event: QuestionEvent) => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

export type UserQuestionService = ReturnType<typeof createUserQuestions>
