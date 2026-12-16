import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createHarness, type Harness } from '../agent/testing/fakes'
import type { NewEntry } from '../contracts'
import { companionChat } from './chat'

describe('detached chat projection and actions', () => {
  let h: Harness
  beforeEach(() => { h = createHarness() })
  afterEach(async () => { await h.runtime.shutdown(); h.cleanup() })

  function setup() {
    const bot = h.bot('Dispatch')
    const dm = h.runtime.openDm(bot.id)
    const service = companionChat({ ...h.services, runtime:h.runtime })
    const key = JSON.stringify([bot.id,dm.id])
    const add = (text: string, patch: Partial<NewEntry> = {}) => h.services.store.entries.append({
      conversationId:dm.id, text, kind:'message', author:{kind:'bot',botId:bot.id},
      mentions:[],mentionsEveryone:false,attachments:[],isStreaming:false,...patch
    })
    return {bot,dm,service,key,add}
  }
  it('opens only the permanent fai DM from Ready and reuses it after other chats', async () => {
    const fai = h.bot('fai')
    const service = companionChat({ ...h.services, runtime:h.runtime })
    const target = service.primaryTarget()!
    const dm = h.services.store.conversations.findDm(fai.id)!
    expect(target).toEqual({key: JSON.stringify([fai.id,dm.id]), botId:fai.id, conversationId:dm.id})
    h.runtime.openDm(h.bot('Specialist').id)
    expect(service.primaryTarget()).toEqual(target)
    expect(service.read(target.key,fai.id,dm.id)).toMatchObject({title:'fai',messages:[]})
    expect(h.engine.turns).toHaveLength(0)
    await service.send(target.key,fai.id,dm.id,'Hello fai','8c8f47c5-a499-4dd7-a3fc-49fab101abda')
    expect(h.transcript(dm.id)[0]).toBe('you: Hello fai')
  })
  it('does not substitute a specialist or open a muted chat from Ready', () => {
    const {service} = setup()
    expect(service.primaryTarget()).toBeUndefined()
    const fai = h.bot('fai', {isPrimary:true})
    const {store} = h.services
    store.bots.update(fai.id,{notify:false})
    expect(service.primaryTarget()).toBeUndefined()
    store.bots.update(fai.id,{notify:true})
    store.settings.update({notifications:{...store.settings.get().notifications, enabled:false}})
    expect(service.primaryTarget()).toBeUndefined()
    expect(store.conversations.findDm(fai.id)).toBeUndefined()
  })
  it('keeps a fresh popup separate from the permanent chat and saves only on send', async () => {
    const fai = h.bot('fai')
    const service = companionChat({ ...h.services, runtime:h.runtime })
    const original = service.primaryTarget()!
    h.engine.script('fai', api => api.say('Received'))
    await h.send(original.conversationId, 'Original message')
    const before = h.transcript(original.conversationId)
    const draft = service.newDraft()!
    expect(draft.chat).toMatchObject({ draft: true, messages: [], title: 'fai' })
    const nonce = 'b8f9e38c-a46c-49c2-83e8-fdeb3c12fe36'
    await expect(draft.send(' ',nonce)).rejects.toThrow('valid message')
    await expect(draft.send('Message','bad nonce')).rejects.toThrow('valid message')
    expect(h.services.store.conversations.list()).toHaveLength(1)
    const first = draft.send('Start fresh',nonce)
    await expect(draft.send('Start fresh',nonce)).rejects.toThrow('unavailable')
    const next = await first
    await h.runtime.idle()
    expect(next.conversationId).not.toBe(original.conversationId)
    expect(service.primaryTarget()).toEqual(original)
    expect(h.services.store.conversations.get(next.conversationId)).toMatchObject({
      kind: 'group', botIds: [fai.id], title: 'fai · Chat 1'
    })
    expect(h.engine.turns.at(-1)).toMatchObject({ inGroup:true, newTexts:['Start fresh'] })
    expect(h.transcript(next.conversationId)).toEqual(['you: Start fresh','fai: Received'])
    await service.send(next.key,fai.id,next.conversationId,'Continue','e819073f-b9d9-4b46-bb31-3fd1b871fba8')
    await h.runtime.idle()
    expect(h.transcript(next.conversationId)).toHaveLength(4)
    const another = await service.newDraft()!.send('New topic','cd5451c9-2c49-4229-91ef-b10f6ce19eda')
    await h.runtime.idle()
    expect(h.services.store.conversations.get(another.conversationId)?.title).toBe('fai · Chat 2')
    expect(h.transcript(another.conversationId)).toEqual(['you: New topic','fai: Received'])
    expect(h.transcript(original.conversationId)).toEqual(before)
  })
  it('blocks popup drafts when notifications are disabled, including after opening', async () => {
    const service = companionChat({ ...h.services, runtime:h.runtime })
    expect(service.newDraft()).toBeUndefined()
    const fai = h.bot('fai')
    const draft = service.newDraft()!
    h.services.store.bots.update(fai.id,{notify:false})
    expect(draft.allowed()).toBe(false)
    expect(service.newDraft()).toBeUndefined()
    await expect(draft.send('Stop','b8f9e38c-a46c-49c2-83e8-fdeb3c12fe36')).rejects.toThrow('unavailable')
    expect(h.services.store.conversations.list()).toHaveLength(0)
  })
  it('bounds the selected transcript and excludes project, tool, attachment and system content', () => {
    const {bot,dm,service,key,add} = setup()
    for (let i=0;i<22;i++) add('Message '+i)
    add('Show sk-secret-value'+'x'.repeat(1900),{attachments:[{id:'a',name:'secret attachment',path:'/secret-path',mimeType:'text/plain',sizeBytes:4}]})
    add('restricted project body',{meta:{projectScoped:true}})
    add('system-only',{author:{kind:'system'}})
    const chat = service.read(key,bot.id,dm.id)
    expect(chat.messages).toHaveLength(18)
    expect(chat.messages.at(-1)!.text).toHaveLength(1600)
    expect(JSON.stringify(chat)).not.toMatch(/restricted project|secret attachment|secret-path|system-only|sk-secret-value/)
    expect(chat.messages[0]!.text).toBe('Message 5')
  })
  it('refuses muted, deleted, read-only and unrelated targets on reads and sends', async () => {
    const {bot,dm,service,key} = setup()
    const other=h.bot('Other')
    expect(service.available(other.id,dm.id)).toBe(false)
    const exchange=h.services.store.conversations.create({kind:'exchange',title:'Private exchange',botIds:[bot.id,other.id]})
    expect(service.available(bot.id,exchange.id)).toBe(false)
    h.services.store.bots.update(bot.id,{notify:false})
    expect(()=>service.read(key,bot.id,dm.id)).toThrow('unavailable')
    await expect(service.send(key,bot.id,dm.id,'Hello','e9fa6670-6985-44d7-874c-4a62ef6b9d49')).rejects.toThrow('unavailable')
    expect(h.engine.turns).toHaveLength(0)
  })
  it('keeps selected project replies in the full app and rejects unrelated answers', async () => {
    const {bot,dm,service,key,add} = setup()
    add('Restricted source',{meta:{selectedResultEntryId:'project-result'}})
    expect(service.read(key,bot.id,dm.id)).toMatchObject({fullReview:true,messages:[]})
    await expect(service.send(key,bot.id,dm.id,'Reply','b7e7feef-536e-410e-aa7a-e0e047fdb748')).rejects.toThrow('pending request')
    expect(()=>service.respond(key,bot.id,dm.id,'another-chat-question','answer')).toThrow('unavailable')
  })
})
