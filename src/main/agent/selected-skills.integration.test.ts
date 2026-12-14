import { readFileSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Bot, Conversation, Skill } from '@shared/domain'
import type { SendMessageRequest } from '@shared/ipc'
import type { SkillSelection } from '@shared/selected-skills'
import { createSkillService } from '../skills/skills'
import { skillTools } from '../tools/builtin/memory-skills'
import { fileTools } from '../tools/builtin/files'
import { prepareSkill } from './selected-skills'
import { teamDirectory } from './team'
import { createHarness, type Harness } from './testing/fakes'

describe('user-selected skills through the turn and approval pipeline', () => {
  let h: Harness, lead: Bot, reader: Bot, writer: Bot, dm: Conversation
  beforeEach(() => {
    h = createHarness()
    const { dataDir, store, bus, skills, tools } = h.services
    // The already-constructed runtime holds this same object. Scan only the disposable test home.
    Object.assign(skills, createSkillService({ dataDir, homeDir: join(dataDir, 'home'), store, bus }))
    tools.register(skillTools({ skills })[0]!)
    for (const tool of h.runtime.assignments.tools()) tools.register(tool)
    lead = h.bot('fai', { isPrimary: true })
    reader = h.bot('Editor', { handle: 'reader' })
    writer = h.bot('Editor', { handle: 'writer' })
    dm = h.runtime.openDm(lead.id)
  })
  afterEach(async () => { await h.runtime.shutdown(); h.cleanup(); vi.restoreAllMocks() })

  function ref(bot: Bot) {
    const { botId, revision } = teamDirectory(h.services).find(item => item.botId === bot.id)!
    return { botId, revision }
  }
  function save(body: string, owner?: Bot, name = 'check-draft') {
    return h.services.skills.save({ name, description: 'Review the draft', body, ownerBotId: owner?.id })
  }
  function choose(bot: Bot, skill: Skill): SkillSelection {
    return prepareSkill(h.services, { ...ref(bot), skillId: skill.id, name: skill.name, updatedAt: skill.updatedAt })
  }
  function message(...selectedSkills: SkillSelection[]): SendMessageRequest {
    return { conversationId: dm.id, text: 'Review this draft', clientNonce: 'selected', selectedSkills,
      mentions: [], mentionsEveryone: false, attachmentPaths: [] }
  }
  function team() {
    return { coordinator: ref(lead), requests: [
      { ...ref(reader), mode: 'ask', brief: 'Check the numbers', files: [] },
      { ...ref(writer), mode: 'assign', brief: 'Check the wording', deliverable: 'One correction', files: [] }
    ] } satisfies NonNullable<SendMessageRequest['team']>
  }
  const entries = (chat = dm) => h.services.store.entries.since(chat.id, 0)
  const receipts = (chat = dm) => entries(chat).filter(e => e.toolCall?.toolName === 'skill')
  async function pending() {
    const cards = () => entries().filter(e => e.approval?.toolName === 'skill' && e.approval.status === 'pending')
    await vi.waitFor(() => expect(cards()).toHaveLength(1))
    return cards()[0]!.approval!.approvalId
  }
  function replaceBody(skill: Skill) {
    // Bypass the service cache and preserve the timestamp to exercise the content pin.
    const path = join(skill.dir, 'SKILL.md')
    writeFileSync(path, readFileSync(path, 'utf8').replace('ORIGINAL_RULE', 'REPLACED_RULE'))
    utimesSync(path, new Date(skill.updatedAt), new Date(skill.updatedAt))
    expect(h.services.skills.get(skill.id).body).toContain('REPLACED_RULE')
  }

  it('loads the exact assigned ID once despite a same-name private skill and a replayed nonce', async () => {
    const library = save('LIBRARY_RULE')
    save('PRIVATE_RULE', lead)
    h.services.store.bots.update(lead.id, { skillIds: [library.id] })
    expect(() => h.services.skills.findForBot(lead.id, library.name)).toThrow(/ambiguous/)
    const request = message(choose(lead, library))
    const sent = await h.runtime.send(request)
    expect((await h.runtime.send(request)).id).toBe(sent.id)
    await h.runtime.idle()
    expect(h.services.store.entries.get(sent.id)?.meta?.selectedSkills).toEqual([
      { botId: lead.id, handle: lead.handle, skillId: library.id, name: library.name }
    ])
    expect(h.engine.turns).toHaveLength(1)
    expect(h.engine.turns[0]?.turnNote).toContain('LIBRARY_RULE')
    expect(JSON.stringify(h.engine.turns)).not.toContain('PRIVATE_RULE')
    expect(receipts()).toMatchObject([{ author: { botId: lead.id }, toolCall: { status: 'done' } }])
    expect(JSON.stringify(entries())).not.toMatch(/LIBRARY_RULE|PRIVATE_RULE/)
    await h.send(dm.id, '$check-draft is a literal example')
    expect(h.engine.turns).toHaveLength(2)
    expect(receipts()).toHaveLength(1)
    expect(h.engine.turns[1]?.turnNote).not.toContain('LIBRARY_RULE')
  })

  it('isolates same-name private instructions across ask, assignment and coordinator turns', async () => {
    const markers = new Map([[reader.id, 'READ_RULE'], [writer.id, 'WRITE_RULE'], [lead.id, 'LEAD_RULE']])
    // Over 24k in total, below the cap for each recipient. Selection order differs from dispatch order.
    const selections = [writer, lead, reader].map(bot => choose(bot, save(markers.get(bot.id)! + 'x'.repeat(8200), bot)))
    await h.runtime.send({ ...message(...selections), team: team() })
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([reader.id, writer.id, lead.id])
    for (const turn of h.engine.turns) {
      const own = markers.get(turn.botId)!
      expect(turn.turnNote).toContain(own)
      for (const marker of markers.values()) if (marker !== own) expect(turn.turnNote).not.toContain(marker)
      expect(JSON.stringify([turn.newTexts, turn.system])).not.toMatch(/READ_RULE|WRITE_RULE|LEAD_RULE/)
      const chat = h.services.store.conversations.get(turn.conversationId)!
      expect(receipts(chat)).toMatchObject([{ author: { botId: turn.botId }, toolCall: { status: 'done' } }])
      expect(JSON.stringify(entries(chat))).not.toMatch(/READ_RULE|WRITE_RULE|LEAD_RULE/)
    }
    expect(entries().filter(e => e.toolCall && e.toolCall.toolName !== 'skill').map(e => e.toolCall?.toolName))
      .toEqual(['send_to_agent', 'assign_to_agent'])
  })

  it('rejects a forged private assignment, a nonparticipant and a changed body before ingesting files', async () => {
    const skill = save('ORIGINAL_RULE', reader)
    h.services.store.bots.update(lead.id, { skillIds: [skill.id] })
    expect(() => choose(lead, skill)).toThrow()
    const choice = choose(reader, skill)
    const ingest = vi.spyOn(h.services.attachments, 'ingest')
    const send = (request: SendMessageRequest) => h.runtime.send({ ...request, attachmentPaths: ['synthetic.txt'] })
    await expect(send(message({ ...choice, ...ref(lead) }))).rejects.toThrow()
    await expect(send(message(choice))).rejects.toThrow()
    replaceBody(skill)
    await expect(send({ ...message(choice), team: team() })).rejects.toThrow()
    expect(ingest).not.toHaveBeenCalled()
    expect(entries()).toHaveLength(0)
    expect(h.engine.turns).toHaveLength(0)
    expect(h.services.store.conversations.findExchange(lead.id, reader.id)).toBeUndefined()
  })

  it('rejects an excessive selection count or combined instruction size before any partial dispatch', async () => {
    const choices = Array.from({ length: 3 }, (_, i) => choose(lead, save('x'.repeat(8200), lead, 'step-' + i)))
    await expect(h.runtime.send(message(...choices))).rejects.toThrow()
    const small = Array.from({ length: 7 }, (_, i) => choose(lead, save('Short rule', lead, 'small-' + i)))
    await expect(h.runtime.send(message(...small))).rejects.toThrow()
    expect(entries()).toHaveLength(0)
    expect(h.engine.turns).toHaveLength(0)
  })

  it.each(['allow', 'deny', 'stop', 'edit', 'revoke'])('resolves a pending skill approval safely on %s', async action => {
    h.services.tools.setPermission('skill', 'ask')
    const skill = save('ORIGINAL_RULE', lead)
    await h.runtime.send(message(choose(lead, skill)))
    const id = await pending()
    expect(h.engine.turns).toHaveLength(0)
    expect(JSON.stringify(entries())).not.toContain('ORIGINAL_RULE')
    if (action === 'edit') replaceBody(skill)
    if (action === 'revoke') h.services.tools.setPermission('skill', 'never')
    if (action === 'stop') h.runtime.stop(dm.id)
    h.services.approvals.resolve(id, action === 'deny' ? 'deny' : 'allow_once')
    await h.runtime.idle()
    expect(entries().filter(e => e.approval)).toHaveLength(1)
    expect(entries().find(e => e.approval)?.approval?.status).toBe(action === 'stop' ? 'expired' : 'resolved')
    expect(receipts()).toHaveLength(1)
    if (action === 'allow') {
      expect(h.engine.turns.map(t => t.turnNote)).toEqual([expect.stringContaining('ORIGINAL_RULE')])
      expect(receipts()[0]?.toolCall?.status).toBe('done')
    } else {
      expect(h.engine.turns).toHaveLength(0)
      const status = receipts()[0]?.toolCall?.status
      if (action === 'stop') expect(status).toBe('cancelled')
      else if (action === 'deny') expect(status).toBe('denied')
      else expect(['denied', 'error']).toContain(status)
    }
    expect(JSON.stringify(h.services.bus.of('conv:entry'))).not.toMatch(/ORIGINAL_RULE|REPLACED_RULE/)
  })

  it('does not merge a stale queued selection into an ordinary turn on either side', async () => {
    dm = h.runtime.openDm(reader.id)
    const skill = save('ORIGINAL_RULE', reader)
    const request = message(choose(reader, skill))
    let release!: () => void
    const hold = new Promise<void>(resolve => { release = resolve })
    h.engine.script(reader.handle, async api => {
      if (h.engine.turns.length === 1) await hold
      api.say('Received')
    })
    const plain = (text: string) => h.runtime.send({ ...request, text, clientNonce: text, selectedSkills: undefined })
    try {
      await plain('hold')
      await vi.waitFor(() => expect(h.engine.turns).toHaveLength(1))
      await plain('before')
      await h.runtime.send(request)
      await plain('after')
      replaceBody(skill)
    } finally { release() }
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.newTexts)).toEqual([['hold'], ['before'], ['after']])
    expect(JSON.stringify(h.engine.turns)).not.toMatch(/ORIGINAL_RULE|REPLACED_RULE/)
    expect(receipts().some(e => e.toolCall?.status === 'done')).toBe(false)
  })

  it('restricts group replies to one selected member and refuses a conflicting broadcast', async () => {
    const group = h.group([lead, reader, writer], { turnPolicy: 'open' })
    const choice = choose(reader, save('NUMBERS_ONLY', reader))
    const request = { ...message(choice), conversationId: group.id }
    await expect(h.runtime.send({ ...request, text: '@everyone please', mentionsEveryone: true })).rejects.toThrow()
    expect(entries(group)).toEqual([])
    await h.runtime.send(request)
    await h.runtime.idle()
    expect(h.engine.turns.map(t => t.botId)).toEqual([reader.id])
    expect(h.engine.turns[0]?.turnNote).toContain('NUMBERS_ONLY')
    expect(entries(group).find(item => item.author.kind === 'user')?.mentions).toEqual([reader.id])
  })

  it('does not request a second approval when a model tries to reload the supplied skill', async () => {
    h.services.tools.setPermission('skill', 'ask')
    const choice = choose(lead, save('ALREADY_READ_RULE', lead))
    h.engine.script(lead.handle, async api => {
      const result = await api.tool('skill', { name: choice.name })
      api.say(JSON.stringify(result.content))
    })
    await h.runtime.send(message(choice))
    h.services.approvals.resolve(await pending(), 'allow_once')
    await h.runtime.idle()
    expect(entries().filter(e => e.approval)).toHaveLength(1)
    expect(entries().at(-1)?.text).toContain('already included')
    expect(JSON.stringify(entries())).not.toContain('ALREADY_READ_RULE')
  })

  it('continues independent work after a definite specialist refusal, with no fallback for the blocked bot', async () => {
    h.services.tools.setPermission('skill', 'ask', reader.id)
    const choice = choose(reader, save('WITHHELD', reader))
    await h.runtime.send({ ...message(choice), team: team() })
    h.services.approvals.resolve(await pending(), 'deny')
    await h.runtime.idle()
    expect(h.engine.turns.map(turn => turn.botId)).toEqual([writer.id, lead.id])
    expect(h.engine.turns.at(-1)?.turnNote).toMatch(/failed/)
    expect(JSON.stringify(h.engine.turns)).not.toContain('WITHHELD')
    expect(entries().some(e => e.toolCall?.resultText?.includes('outcome is unknown'))).toBe(false)
  })

  it('exposes listed resources to the selected bot through read_file and rechecks file access', async () => {
    const skill = save('Read the supporting text.', lead)
    writeFileSync(join(skill.dir, 'numbers.txt'), 'TOTAL_17')
    writeFileSync(join(skill.dir, '..', 'unlisted.txt'), 'MUST_STAY_PRIVATE')
    const base = 'skill://' + skill.id + '/'
    const { tools, dataDir } = h.services
    tools.register(fileTools({ homeDir: dataDir, skillDirsForBot: id => id === lead.id ? [skill.dir] : [] })[0]!)
    tools.setPermission('read_file', 'always')
    const outputs: string[] = []
    h.engine.script(lead.handle, async api => {
      for (const path of [base + 'numbers.txt', base + '../unlisted.txt', base + 'SKILL.md', base + 'numbers.txt']) {
        if (outputs.length === 3) tools.setPermission('read_file', 'never')
        outputs.push(JSON.stringify((await api.tool('read_file', { path })).content))
      }
      api.say('Reviewed')
    })
    await h.runtime.send(message(choose(lead, skill)))
    await h.runtime.idle()
    expect(outputs).toHaveLength(4)
    expect(outputs[0]).toContain('TOTAL_17')
    expect(outputs[0]).toContain(base)
    expect(outputs.slice(1).join(' ')).not.toMatch(/TOTAL_17|MUST_STAY_PRIVATE|Read the supporting/)
    expect(outputs.join(' ')).not.toContain(skill.dir)
  })
})
