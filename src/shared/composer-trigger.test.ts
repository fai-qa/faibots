import { describe, expect, it } from 'vitest'
import { composerTrigger, isComposerToken, MAX_TRIGGER_OFFSET } from './composer-trigger'

const atEnd = (text: string) => composerTrigger(text, text.length)

describe('composer triggers', () => {
  it('keeps Windows switches and literal paths intact without blocking ordinary prose', () => {
    for (const line of ['dir /s', 'COPY /b', 'robocopy a b /mir', 'app.exe /help', 'ipconfig /all'])
      expect(atEnd(line)).toBeUndefined()
    expect(atEnd('Start @review')).toMatchObject({ kind: '@', query: 'review' })
  })

  it('returns exact textarea offsets and one raw query in mixed prose', () => {
    for (const [prefix, token] of [
      ['', '@'], ['مراجعة،', '@فَهْد'], ['📈\nAsk ', '@team_lead-2'], ['Hello (', '@Zoë'],
      ['', '/'], ['سطر أول\r\n', '/ترجمة'], ['Use ', '/weekly-'], ['Then ', '$'], ['تحقق من ', '$financial-analysis']
    ] as const) {
      const text = prefix + token
      expect(atEnd(text), text).toEqual({ kind: token[0], start: prefix.length, end: text.length, query: token.slice(1) })
      expect(composerTrigger(text + '، continue', text.length), text).toEqual(atEnd(text))
    }
    expect(atEnd('ask @writer now')).toBeUndefined()
    expect(composerTrigger('ask @writer-team', 11)).toBeUndefined()
    expect(composerTrigger('use $skill_2', 10)).toBeUndefined()
    expect(composerTrigger('/hello', 1)).toBeUndefined()
    expect(composerTrigger('@writer, continue', 7)?.query).toBe('writer')
    expect(atEnd('Set a meeting with @writer')?.query).toBe('writer')
    expect(atEnd('Export this via /report')?.query).toBe('report')
  })

  it('does not treat addresses, paths, dates, money or shell syntax as a request', () => {
    for (const text of [
      'mail@host', 'mail+@host', 'name_@writer', 'mailto:@host', 'https://a.test/@writer', 'file:///tmp/@writer',
      'https://site.test/help', 'https://site.test?q=me,@writer', 'www.example.org/help', './help', '../help', 'C:\\apps\\@writer', '/home', '/usr/bin',
      '~/file', '/2026', '14/12/2026', '١٤ /', '24 /12', '12/03', '/tmp', '//', '/help/topic', 'cd /docs',
      '$1', '$١٢٠', '$1.50', 'US$20', '$HOME', '$PATH', '$env', '$env:USER', '$my_var', '$?', '$$',
      'const total = $amount', 'return $result', '$one -eq $two', 'Get-ChildItem $pathName', 'total = $item',
      'set $foo', 'left | $right', 'x => $value', 'let rate = $cost', 'foreach ($x',
      'echo $foo', 'Write-Host $item', 'export VALUE=$item', '$' + '{name}', '$(pwd)', 'npm i @scope/package'
    ]) expect(atEnd(text), text).toBeUndefined()
    expect(composerTrigger('/help/topic', 5)).toBeUndefined()
    expect(composerTrigger('run $file.txt', 9)).toBeUndefined()
  })

  it('ignores literal contexts, including incomplete quotes and fences while typing', () => {
    for (const prefix of [
      '\\', '\x60', '\x60\x60a \x60 ', '\x60\x60\x60js\n', '~~~ts\n', '    ', '\t', '> ', '> note\ncontinued ',
      '“', '«example ', '"a \\"quoted\\" ', "'see ", '‘see ', '「', '[example ', '[link](', '"first line\n'
    ]) {
      for (const token of ['@bot', '$skill', '/help']) {
        const text = prefix + token
        expect(atEnd(text), text).toBeUndefined()
        expect(isComposerToken(text, prefix.length, token), text).toBe(false)
      }
    }
    expect(atEnd('\x60@sample\x60 then @bot')?.query).toBe('bot')
    expect(atEnd('~~~\n@example\n~~~\n/translate')?.kind).toBe('/')
    expect(atEnd('> quoted\n\n$skill')?.kind).toBe('$')
    expect(atEnd('Don’t quote "hello". @bot')?.kind).toBe('@')
  })

  it('bounds queries and context and rejects impossible offsets', () => {
    for (const n of [-1, 0, 1.5, 4, NaN, Infinity]) expect(composerTrigger('@go', n)).toBeUndefined()
    expect(atEnd('@' + 'z'.repeat(1000))).toBeUndefined()
    const edge = 'x'.repeat(MAX_TRIGGER_OFFSET - 4) + ' @go'
    expect(atEnd(edge)?.query).toBe('go')
    expect(atEnd('x' + edge)).toBeUndefined()
    expect(isComposerToken('x' + edge, edge.length - 2, '@go')).toBe(false)
    expect(atEnd('\x60\x60\x60\n' + 'z'.repeat(1_000_000) + '\n@go')).toBeUndefined()
  })
})

describe('selected token validation', () => {
  it('requires the exact selected text and boundaries after edits', () => {
    expect(isComposerToken('📈 @team-2،', 3, '@team-2')).toBe(true)
    expect(isComposerToken('Use $skill-name.', 4, '$skill-name')).toBe(true)
    expect(isComposerToken('Use $skill-name.', 4, '$SKILL-NAME')).toBe(false)
    expect(isComposerToken('Use $skill-name.', 5, '$skill-name')).toBe(false)
    for (const token of ['@', '$', '/help', 'word', '@a b', '$name!', '$123', '$٢٣', '$HOME']) expect(isComposerToken(token, 0, token)).toBe(false)
    for (const suffix of ['-team', '_new', 'z', '٢', '\u0301', '.com', '/files', '\\foo', '@x']) {
      expect(isComposerToken('@writer' + suffix, 0, '@writer'), suffix).toBe(false)
      expect(isComposerToken('$skill' + suffix, 0, '$skill'), suffix).toBe(false)
    }
    expect(isComposerToken('https://test/@writer', 13, '@writer')).toBe(false)
    expect(isComposerToken('See “@writer”', 5, '@writer')).toBe(false)
    expect(isComposerToken('$skill', -1, '$skill')).toBe(false)
  })
})
