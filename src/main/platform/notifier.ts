// Decides when to raise a desktop notification: a bot finished a reply, or it is waiting for the
// user's approval, while the window is not focused. Pure logic (no Electron import), so it is
// testable; index.ts passes in the real notify() and window focus check.

import type { Conversation, Id } from '@shared/domain'
import type { EventMap } from '@shared/ipc'
import type { ApprovalEvent, Store } from '../contracts'
import { isProjectHistory } from '../agent/history'

export interface NotifierDeps {
  store: Pick<Store, 'bots' | 'conversations' | 'entries' | 'settings'>
  redact(text: string): string
  isWindowFocused(): boolean
  show(input: { title: string; body: string; urgent: boolean; conversationId: Id }): void
}

const preview = (text: string) => {
  const flat = text.replace(/[`*_#>\[\]]/g, '').replace(/\s+/g, ' ').trim()
  return flat.length > 140 ? `${flat.slice(0, 139)}…` : flat
}

export function createNotifier(deps: NotifierDeps) {
  const { store } = deps

  // A turn can go idle with a partial answer or a pending question. Only the
  // confirmed final post can appear on either desktop surface.
  function reply({ botId, conversationId, entryId, triggerEntryId }: EventMap['turn:replied']) {
    const chat = store.conversations.get(conversationId)
    const settings = store.settings.get()
    const bot = store.bots.get(botId)
    if (!chat || chat.kind === 'exchange' || !chat.botIds.includes(botId) || !settings.notifications.enabled || !bot?.notify) return
    const entry = store.entries.get(entryId)
    if (!entry || entry.conversationId !== conversationId || entry.kind !== 'message' || entry.author.kind !== 'bot' ||
        entry.author.botId !== botId || entry.isStreaming || !entry.text.trim() || isProjectHistory(entry)) return
    const task = triggerEntryId ? store.entries.get(triggerEntryId) : undefined
    if (triggerEntryId && (!task || task.conversationId !== conversationId || isProjectHistory(task))) return
    const trigger = task?.trigger
    const routine = trigger?.kind === 'workflow' ? trigger.workflowName : trigger?.kind === 'routine' ? trigger.routineName : undefined
    const where = chat.kind === 'group' ? ` in ${chat.title || 'your group'}` : ''
    return {
      title: routine ? `${routine}: ${bot.name} finished` : `${bot.name} replied${where}`,
      unread: chat.unreadCount,
      text: settings.background.activityPreviews === false ? undefined : deps.redact(entry.text)
    }
  }

  /** Exchanges are side chats; point the user at the conversation the chain started from. */
  const rootOf = (conversation: Conversation | undefined): Conversation | undefined => {
    let current = conversation
    for (let depth = 0; current?.kind === 'exchange' && current.origin && depth < 10; depth++) {
      current = store.conversations.get(current.origin.conversationId)
    }
    return current
  }

  return {
    reply,
    onEvent<C extends keyof EventMap>(channel: C, payload: EventMap[C]): void {
      if (channel !== 'turn:replied' || deps.isWindowFocused()) return
      const ids = payload as EventMap['turn:replied']
      const post = reply(ids)
      if (!post) return
      deps.show({
        title: post.title,
        body: preview(post.text ?? '') || 'Open faibots to read the reply.',
        urgent: false,
        conversationId: ids.conversationId
      })
    },

    onApproval(event: ApprovalEvent): void {
      if (event.state !== 'pending' || deps.isWindowFocused() || !store.settings.get().notifications.enabled ||
          !store.bots.get(event.ctx.bot.id)?.notify) return
      const root = rootOf(store.conversations.get(event.ctx.conversation.id)) ?? event.ctx.conversation
      const summary = event.ctx.projectScoped || event.ctx.projectResultTrigger ? '' : preview(deps.redact(event.summary))
      deps.show({
        title: `${event.ctx.bot.name} needs your OK`,
        body: summary || 'Open faibots to review this request.',
        urgent: true,
        conversationId: root.id
      })
    }
  }
}
