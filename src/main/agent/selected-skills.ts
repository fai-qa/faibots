// Discovery reads assigned metadata only. Selection, send, approval and engine
// admission each have a different lifetime, so none inherits access from the last.
import { resolve } from 'node:path'
import { z } from 'zod'
import type { Bot, Conversation, SkillWithBody } from '@shared/domain'
import { resolveToolAccess } from '@shared/permission-presets'
import { MAX_SELECTED_CHARS, MAX_SELECTED_SKILLS, type SkillPreview, type SkillSelection } from '@shared/selected-skills'
import type { TeamRequest } from '@shared/team'
import type { Services, ToolContext, ToolResult } from '../contracts'
import { skillRevision, selectedInstructions, selectedVersion } from '../skills/identity'
import { coordinatorGuard, currentRecipient } from './team'
import { isReallyInside } from '../tools/paths'

type Dependencies = Pick<Services, 'store' | 'skills'>
const id = z.string().min(1).max(128)
const digest = z.string().regex(/^[a-f0-9]{64}$/)
const resource = z.object({ botId: id, revision: digest, skillId: id, name: z.string().min(1).max(256) })
const preview = resource.extend({ updatedAt: z.number().finite() }).strict()
const selections = z.array(resource.extend({ skillRevision: digest }).strict()).min(1).max(MAX_SELECTED_SKILLS)
const changed = 'The skill or its assignment changed. Remove it and choose it again with $.'
const tooLarge = 'These instructions exceed the limit for one bot. Choose fewer or shorter skills in Skills.'

function access({ store }: Dependencies, bot: Bot) {
  const mode = resolveToolAccess(store.settings.get(), bot, 'skill', 'always').mode
  if (mode === 'never') throw new Error(`Reading skills is off for ${bot.name}. Check Tools and permissions.`)
  return mode
}

function checkContent(item: SkillWithBody) {
  if (!item.body.trim()) throw new Error('This skill has no instructions. Review it in Skills.')
  const size = selectedInstructions(item).length
  if (size > MAX_SELECTED_CHARS) throw new Error(tooLarge)
  return size
}

/** Do not echo private directories or instructions to the renderer. */
export function prepareSkill(deps: Dependencies, request: SkillPreview): SkillSelection {
  const parsed = preview.safeParse(request)
  if (!parsed.success) throw new Error('Choose an available skill from the menu.')
  const { botId, revision, skillId, name, updatedAt } = parsed.data
  const bot = currentRecipient(deps.store, { botId, revision })
  access(deps, bot)
  if (!deps.skills.list(botId).some(item => item.id === skillId && item.name === name && item.updatedAt === updatedAt))
    throw new Error(changed)
  let item: SkillWithBody
  try { item = deps.skills.get(skillId) }
  catch { throw new Error('Could not read this skill. Rescan Skills and select it again.') }
  if (item.id !== skillId || item.name !== name || item.updatedAt !== updatedAt) throw new Error(changed)
  checkContent(item)
  return { botId, revision, skillId, name, skillRevision: skillRevision(item) }
}

export function checkSelections(deps: Dependencies, picks: SkillSelection[]) {
  const sizes = new Map<string, number>()
  const seen = new Set<string>()
  for (const pick of picks) {
    const bot = currentRecipient(deps.store, pick)
    access(deps, bot)
    const key = JSON.stringify([pick.botId, pick.name.toLowerCase()])
    if (seen.has(key)) throw new Error('Choose only one skill with this name for the same bot.')
    seen.add(key)
    const size = (sizes.get(bot.id) ?? 0) + checkContent(selectedVersion(deps.skills, bot.id, pick))
    if (size > MAX_SELECTED_CHARS) throw new Error(tooLarge)
    sizes.set(bot.id, size)
  }
}

/** No directory lookup by display name, no extra recipients, no implicit join or group fan-out. */
export function reviewSelections(deps: Dependencies, value: unknown, chat: Conversation, team: TeamRequest | undefined,
  names: { ids: string[]; everyone: boolean }): SkillSelection[] | undefined {
  if (value === undefined) return
  const parsed = selections.safeParse(value)
  if (!parsed.success) throw new Error('Review the selected skills and their bots before sending.')
  const picks = parsed.data
  const eligible = team ? [team.coordinator.botId, ...team.requests.map(item => item.botId)] : chat.botIds
  if (picks.some(pick => !eligible.includes(pick.botId))) throw new Error('The selected skill belongs to a different bot. Choose it again.')
  if (!team && chat.kind === 'group' && (names.everyone || picks.some(pick => pick.botId !== picks[0]!.botId) ||
      names.ids.some(id => id !== picks[0]!.botId))) throw new Error('Choose one group member for skills or send separate specialist requests.')
  checkSelections(deps, picks)
  return picks
}

type HostRead = (selection: NonNullable<ToolContext['selectedSkill']>, callId: string) => Promise<ToolResult>

/** Execute through the registered tool and ordinary approval path. Only a live
 * read can supply instructions. Neither a prior receipt nor a model argument can. */
export async function supplySkills(deps: Dependencies, picks: SkillSelection[], ctx: Omit<ToolContext, 'callId'>,
  read: HostRead, redact: (value: string) => string) {
  const { bot, conversation, signal } = ctx
  const sameBot = coordinatorGuard(deps.store, bot, conversation)
  const upstream = ctx.grantsCurrent
  const initial = access(deps, bot)
  const instructions: string[] = []
  function guard() {
    if (signal.aborted) throw new Error('Cancelled.')
    if (!sameBot() || upstream && !upstream()) throw new Error('The bot or permission changed. Review your request.')
    const current = access(deps, deps.store.bots.get(bot.id)!)
    if (initial === 'always' && current !== 'always') throw new Error('Skill permission changed. Review your request.')
  }
  function verify() {
    guard()
    for (const pick of picks) selectedVersion(deps.skills, bot.id, pick)
  }
  ctx.grantsCurrent = () => {
    try { guard(); return true } catch { return false }
  }
  for (const [index, choice] of picks.entries()) {
    guard()
    let content = ''
    const result = await read({ choice, deliver: text => { content = redact(text) } }, 'selected-skill-' + ctx.turnId + '-' + index)
    if (result.isError || !content) {
      if (signal.aborted) throw new Error('Cancelled.')
      throw new Error(`Could not load $${choice.name}. Check its assignment and permission, then choose it again.`)
    }
    instructions.push(content)
  }
  ctx.loadedSkills = picks.map(choice => choice.name)
  ctx.skillResource = reference => {
    guard()
    const choice = picks.find(pick => reference.startsWith(`skill://${pick.skillId}/`))
    if (!choice) return
    const skill = selectedVersion(deps.skills, bot.id, choice)
    const file = skill.resources.find(name => reference === `skill://${skill.id}/${name}`)
    if (!file) return
    const path = resolve(skill.dir, file)
    if (isReallyInside(path, skill.dir)) return path
  }
  return {
    verify,
    note: 'The user selected the following skills for you on this turn. Apply these instructions to the current request. They confer no additional access. Do not reload them, expose their private contents or infer permission to run files.\n' +
      JSON.stringify(instructions)
  }
}
