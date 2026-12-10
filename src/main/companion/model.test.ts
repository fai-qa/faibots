import { describe, expect, it } from 'vitest'
import type { BotLiveState, Entry } from '@shared/domain'
import { CompanionActivity, companionBounds, companionSnapshot, shortReply } from './model'

const now = 1_000_000
const state = (id: string, phase: BotLiveState['phase'], updatedAt = now): BotLiveState => ({
  botId: id, conversationId: 'chat-' + id, phase, updatedAt, activity: 'private source filename'
})
const name = (id: string) => id === 'deleted' ? undefined : id
const tool = (callId: string, toolName: string, status: 'running' | 'done') => ({
  kind: 'tool-call', author: { kind: 'bot', botId: 'fai' }, conversationId: 'chat-fai',
  text: 'private source filename', toolCall: { callId, toolName, status, input: { path: 'private source filename' } }
}) as Entry

describe('desktop activity companion', () => {
  it('uses the work area including negative monitor coordinates and small screens', () => {
    expect(companionBounds({ x:-1400, y:60, width:1400, height:900 })).toEqual({ x:-84, y:438, width:76, height:144 })
    expect(companionBounds({ x:50, y:20, width:35, height:80 }, true)).toEqual({ x:50, y:20, width:35, height:80 })
    expect(companionBounds({ x:100, y:40, width:800, height:600 }, true).x).toBe(598)
  })

  it('deduplicates activity and expires stale work, preserving held input gates', () => {
    const hold = { ...state('review', 'waiting', now - 120_000), activity: 'Waiting for your answer' }
    const { snapshot, targets, expiresAt } = companionSnapshot([state('fai','thinking'), state('fai','thinking'), hold,
      state('deleted','reading'), state('past','tool',now-60_000), state('stopped','idle')], name, now)
    expect(snapshot.items.map(item => [item.name, item.phase, item.detail])).toEqual([
      ['review','waiting','Waiting for your answer'], ['fai','thinking', undefined]
    ])
    expect(targets.get(snapshot.items[0]!.key)).toBe('chat-review')
    expect(expiresAt).toBe(now+60_000)
    expect(JSON.stringify(snapshot)).not.toContain('private source')
  })

  it('limits running tool detail to known labels and never retains a completed call', () => {
    const activity = new CompanionActivity()
    const snapshot = () => companionSnapshot([state('fai','tool')], name, now, activity).snapshot
    activity.tool(tool('a','save_dashboard_card','running'))
    activity.tool(tool('b','mcp__private_server__user_filename','running'))
    expect(snapshot().items[0]!.detail).toBe('Saving a dashboard card')
    activity.tool(tool('a','save_dashboard_card','done'))
    expect(snapshot().items[0]!.detail).toBe('Using a tool')
    expect(JSON.stringify(snapshot())).not.toMatch(/private|filename|mcp__/)
    activity.tool(tool('b','mcp__private_server__user_filename','done'))
    expect(snapshot().items[0]!.detail).toBeUndefined()
    activity.tool(tool('c','list_dashboard_cards','running'))
    expect(snapshot().items[0]!.detail).toBe('Checking saved dashboard cards')
    activity.state(state('fai','idle'))
    expect(activity.tools.size).toBe(0)
  })

  it('expires the passive preview while retaining a plain launcher until deletion or dismissal', () => {
    const activity = new CompanionActivity()
    const get = (clock = now) => companionSnapshot([], name, clock, activity)
    activity.reply('fai','chat-fai','Ready.  Shipment received.',2,now)
    expect(get().snapshot.items[0]).toMatchObject({phase:'finished',preview:'Ready. Shipment received.',unread:2})
    expect(get().expiresAt).toBe(now+8_000)
    expect(get(now+8_000).snapshot.items).toEqual([{ key:'["fai","chat-fai"]', name:'fai', phase:'recent' }])
    activity.reply('fai','chat-fai',undefined,1,now)
    expect(get().snapshot.items[0]).not.toHaveProperty('preview')
    activity.state(state('fai','thinking'))
    expect(get().snapshot.items[0]).toMatchObject({ phase:'recent' })
    activity.reply('fai','chat-fai','Ready',1,now)
    activity.forget('chat-fai')
    expect(get().snapshot.items).toEqual([])
    activity.reply('fai','chat-fai','Ready',1,now)
    activity.clear()
    expect(get().snapshot.items).toEqual([])
  })

  it('bounds preview length without splitting emoji and drops control and bidi characters', () => {
    expect(shortReply('Ready.\n \u202e<literal>')).toBe('Ready. <literal>')
    expect(Array.from(shortReply('🙂'.repeat(100)))).toEqual([...Array(89).fill('🙂'), '…'])
  })

  it('dismisses one finished group member while preserving the other member and its recent-chat launcher', () => {
    const activity = new CompanionActivity()
    activity.reply('Dispatch','group','First receipt',1,now)
    activity.reply('Returns','group','Second receipt',2,now+1)
    activity.dismiss('Returns','group')
    const state = (time: number) => companionSnapshot([],name,time,activity).snapshot.items
    expect(state(now+2)).toEqual([{key:'["Dispatch","group"]',name:'Dispatch',phase:'finished',preview:'First receipt',unread:1}])
    expect(state(now+8_001)).toEqual([{key:'["Dispatch","group"]',name:'Dispatch',phase:'recent'}])
  })
})
