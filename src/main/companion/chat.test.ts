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
