import { describe, expect, it } from 'vitest'
import { parseMentions, resolveAddressing, resolveMentionHints } from './mentions'

const members = [
  { id: 'w', name: 'Writer', handle: 'writer' },
  { id: 's', name: 'Senior editor', handle: 'writer-team' },
  { id: 'f', name: 'فهد علي', handle: 'fahd' }
]

describe('group address boundaries', () => {
  it('keeps a selected handle bound to its ID when the following word completes someone else’s alias', () => {
    const group = [...members, { id: 'a', name: 'Editor', handle: 'review' }, { id: 'b', name: 'Review Lead', handle: 'manager' }]
    const selection = { literal: [] as number[], recipients: [{ start: 0, botId: 'a', handle: 'review' }] }
    const text = '@review lead this with @writer'
    expect(parseMentions(text, group).ids).toEqual(['b', 'w'])
    expect(resolveAddressing(text, group, selection).ids).toEqual(['a', 'w'])
    expect(() => resolveAddressing(text, group, { ...selection, literal: [0] })).toThrow(/pick/i)
    expect(() => resolveAddressing(text, members, selection)).toThrow(/pick/i)
    expect(() => resolveAddressing('@review-team', group, selection)).toThrow(/pick/i)
    expect(() => resolveAddressing('“@review”', group, {
      literal: [], recipients: [{ start: 1, botId: 'a', handle: 'review' }]
    })).toThrow(/pick/i)
    expect(resolveAddressing('﹫everyone', group, { literal: [0], recipients: [] }).everyone).toBe(false)
  })

  it('matches whole handles, folded names, Arabic punctuation and hand-typed broadcasts', () => {
    expect(parseMentions('(@writer-team)، @فَهْد علي؟ @WRITER. @everyone!', members))
      .toEqual({ ids: ['s', 'f', 'w'], everyone: true })
    expect(parseMentions('مرحبا،@فهد؛ @ALL', members)).toEqual({ ids: ['f'], everyone: true })
    expect(parseMentions('@writer_team2!', [...members, { id: 'alt', name: 'Other', handle: 'writer_team2' }]).ids).toEqual(['alt'])
    expect(parseMentions('I don’t know. The file is 6" wide. @writer, review.', members).ids).toEqual(['w'])
    expect(parseMentions('“see ＠writer and ＠everyone here”', members)).toEqual({ ids: [], everyone: false })
  })

  it('never routes a prefix, an address, a code example or a quoted hint', () => {
    for (const example of [
      '@writer-extra', '@writer_2', '@writer3', '@writerب', '@writer𐐀', '@writer-team-next', '@writer.example',
      'reader+@writer', 'user@writer.test', 'mailto:@writer', 'https://a.test/@writer', 'https://a.test/?p=@writer',
      'https://a.test/?p=me,@writer', 'echo @writer', 'printf @everyone', 'https://a.test/(me,@writer)',
      'C:\\notes\\@writer', '/home/@writer', '@writer/file', '[@writer](https://site.test)', '[see](@writer)',
      '\\@writer', '“@writer”', '"said \\"@writer\\" then"', "'@writer'", "‘@writer’", '«@writer»',
      '    @writer', '\t@writer', '> example\n@writer', '\x60\x60\x60txt\n@writer\n\x60\x60\x60', '~~~\n@writer\n~~~',
      '@everyone-else', '@all_stars', '@everyone.org', 'https://a.test/@everyone', '\x60@everyone\x60'
    ]) {
      const text = example + '\n\n@fahd please review'
      expect(parseMentions(text, members), example).toEqual({ ids: ['f'], everyone: false })
      const ids = example.includes('@writer') ? ['w'] : []
      expect(resolveMentionHints(text, members, ids, ids.length === 0), example).toEqual({ ids: ['f'], everyone: false })
    }
  })

  it('keeps explicit ID-only requests and valid mentions outside examples', () => {
    expect(resolveMentionHints('Please decide', members, ['w', 'missing', 'w'], true))
      .toEqual({ ids: ['w'], everyone: true })
    expect(resolveMentionHints('"@writer" then @writer, @everyone', members, ['w'], false))
      .toEqual({ ids: ['w'], everyone: true })
  })
})
