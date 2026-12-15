import { randomUUID } from 'node:crypto'
import type { CompanionChat, CompanionMessage } from '@shared/activity-companion'
import { MAX_QUESTION_ANSWER } from '@shared/user-questions'
import type { Services } from '../contracts'
import { isProjectHistory } from '../agent/history'
import { MAIN_BOT_NAME } from '../store/bots'

const MAX_MESSAGES = 18
const MAX_EXCERPT = 1600

function messageFields(text: unknown, nonce: unknown) {
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_QUESTION_ANSWER ||
    typeof nonce !== 'string' || !/^[a-f0-9-]{36}$/i.test(nonce)) throw Error('Enter a valid message.')
  return { text, clientNonce: 'companion-'+nonce, mentions: [], mentionsEveryone: false, attachmentPaths: [] }
}

/** Only the explicitly opened desktop chat receives text. Do not project tools, attachments or restricted project turns. */
export function companionChat(services: Pick<Services, 'store' | 'secrets' | 'runtime' | 'questions'>) {
  const { store, secrets } = services
  function primary() {
    const bot = store.bots.list().find(b => b.isPrimary && b.name === MAIN_BOT_NAME)
    return bot?.notify && store.settings.get().notifications.enabled ? bot : undefined
  }
  function newDraft() {
    const bot = primary()
    if (!bot) return
    const botId = bot.id
    const chat: CompanionChat = { key: randomUUID(), title: bot.name, draft: true, messages: [], fullReview: false }
    const allowed = () => primary()?.id === botId
    let conversationId: string | undefined
    let sending = false
    return {
      chat, allowed,
      async send(text: unknown, nonce: unknown) {
        const message = messageFields(text, nonce)
        if (sending || !allowed()) throw Error('This chat is unavailable here.')
        // Each bot has one permanent DM. A one-member group gives the new thread its own history.
        if (!conversationId) {
          const titles = new Set(store.conversations.list().map(c => c.title))
          const prefix = bot.name + ' · Chat '
          let number = 1
          while (titles.has(prefix + number)) number++
          conversationId = services.runtime.createGroup({
            title: prefix + number, botIds: [botId],
            settings: { turnPolicy: 'mentions', maxRounds: 1, allowBotToBot: false }
          }).id
        }
        const thread = store.conversations.get(conversationId)
        if (thread?.botIds.length !== 1 || thread.botIds[0] !== botId) throw Error('This chat is unavailable here.')
        sending = true
        try {
          await services.runtime.send({ conversationId, ...message })
          return { key: JSON.stringify([botId, conversationId]), botId, conversationId }
        } catch (error) {
          sending = false
          throw error
        }
      }
    }
  }
  function available(botId: string, conversationId: string) {
    const chat = store.conversations.get(conversationId)
    return !!(chat && chat.kind !== 'exchange' && chat.botIds.includes(botId) &&
      store.bots.get(botId)?.notify && store.settings.get().notifications.enabled)
  }
  function read(key: string, botId: string, conversationId: string): CompanionChat {
    if (!available(botId, conversationId)) throw Error('This chat is unavailable here.')
    const chat = store.conversations.get(conversationId)!
    const rows = store.entries.page(conversationId, { limit: 100 }).entries
    const messages: CompanionMessage[] = []
    let fullReview = false
    for (const row of rows) {
      if (row.approval?.status === 'pending') fullReview = true
      if (row.kind !== 'message' || row.isStreaming || row.author.kind === 'system') continue
      const author = row.author.kind === 'bot' ? store.bots.get(row.author.botId) : undefined
      if (isProjectHistory(row) || (row.author.kind === 'bot' && (!author?.notify || !chat.botIds.includes(author.id)))) {
        if (row.meta?.userQuestion?.status === 'pending') fullReview = true
        continue
      }
      const text = secrets.redact(row.text.trim())
      if (!text) continue
      const question = row.meta?.userQuestion
      messages.push({
        id: row.id, who: row.author.kind === 'user' ? 'self' : 'bot', name: author?.name ?? 'You',
        text: text.length <= MAX_EXCERPT ? text : text.slice(0,MAX_EXCERPT-1) + '…',
        ...(question && { question: { id: question.id, status: question.status, options: question.options.map(value => secrets.redact(value)) } })
      })
    }
    const latest = rows.findLast(e => e.kind === 'message')
    if (latest && isProjectHistory(latest)) fullReview = true
    if (messages.length > MAX_MESSAGES && messages.slice(0,-MAX_MESSAGES).some(m => m.question?.status === 'pending')) fullReview = true
    return { key, title: chat.kind === 'group' && chat.title ? chat.title : store.bots.get(botId)!.name, messages: messages.slice(-MAX_MESSAGES), fullReview }
  }
  return {
    available, read, newDraft,
    primaryTarget() {
      // Resolve the permanent fai DM only on a Ready click, never from the last active chat.
      const bot = primary()
      if (!bot) return
      const dm = services.runtime.openDm(bot.id)
      if (dm.kind !== 'dm' || dm.botIds.length !== 1 || dm.botIds[0] !== bot.id) return
      return { key: JSON.stringify([bot.id, dm.id]), botId: bot.id, conversationId: dm.id }
    },
    hasEntries(conversationId: string) {
      return store.entries.page(conversationId,{ limit: 1 }).entries.length > 0
    },
    async send(key: string, botId: string, conversationId: string, text: unknown, nonce: unknown) {
      const message = messageFields(text, nonce)
      const chat = read(key,botId,conversationId)
      if (chat.fullReview || chat.messages.some(m => m.question?.status === 'pending')) throw Error('Finish the pending request before sending another message.')
      await services.runtime.send({ conversationId, ...message })
    },
    respond(key: string, botId: string, conversationId: string, id: unknown, text: unknown) {
      const chat = read(key,botId,conversationId)
      if (typeof id !== 'string' || !chat.messages.some(m => m.question?.id === id && m.question.status === 'pending')) throw Error('This question is unavailable here.')
      if (text === null) services.questions.respond({ questionId: id, action: 'dismiss' })
      else {
        if (typeof text !== 'string' || !text.trim() || text.length > MAX_QUESTION_ANSWER) throw Error('Enter a valid answer.')
        services.questions.respond({ questionId: id, action: 'answer', text })
      }
    }
  }
}
export type CompanionChatService = ReturnType<typeof companionChat>
