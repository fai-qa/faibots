import { describe, expect, it } from 'vitest'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { createSpelling, parseSpellingReply, spellingDir } from '../src/main/spelling/engine'
import { SPELLING_BATCH, wordLanguage } from '../src/shared/spelling'
import { shiftSelection, wordKey, writingWords } from '../src/renderer/src/spelling/words'

describe('local spelling', () => {
  it('retains UTF-16 offsets, contractions, diacritics and bidi punctuation', () => {
    const text = '📋 “It’s” a test.\r\nالسَّلَامُ، مدرررسة! hello'
    const words = writingWords(text)
    expect(words.map(w => w.text)).toEqual(['It’s', 'test', 'السَّلَامُ', 'مدرررسة', 'hello'])
    expect(words.map(w => text.slice(w.start, w.end))).toEqual(words.map(w => w.text))
    expect(wordKey('It’s')).toBe("it's")
    expect(wordKey('جُـوري')).toBe(wordKey('جوري'))
  })

  it('keeps commands, handles, mail, URLs, technical identifiers and code out of the dictionary', () => {
    const text = [
      'ask @future-name @شركة $some-skill /do-it (https://some.invalid/test) one@two.com',
      'fai faibots openai chatgpt FAIBOTS MCP JSON CamelCase example.pdf file_name 12/02/2026',
      'before `code goes here` after', '    indented code',
      '```ts', 'function example() {}', '```', '~~~', 'another example', '~~~',
      'review C:\\folder\\file.txt /home/user'
    ].join('\n')
    expect(writingWords(text).map(w => w.text)).toEqual(['ask', 'before', 'after', 'review'])
  })

  it('does not offer to learn secrets, including wrapped assignments and tables', () => {
    for (const value of ['API key: fictionalvalue', 'password =\nfictionalvalue|data', 'Authorization: Bearer fictionalvalue',
      'access_token = fictionalvalue', 'sk-proj-pretendtoken', '| System | Password |\n| Test | fictionalvalue |']) {
      expect(writingWords(value)).toEqual([])
    }
  })

  it('bounds long multiline and unbroken drafts while preserving code exclusions and offsets', () => {
    const prefix = 'zz '.repeat(666665)
    const words = writingWords(prefix + 'speling', prefix.length)
    expect(words.length).toBeLessThan(3000)
    expect(words.at(-1)).toEqual({ text: 'speling', start: prefix.length, end: prefix.length + 7 })
    expect(writingWords('~~~\n' + prefix + 'speling', prefix.length)).toEqual([])
  })

  it('keeps the caret and forward or backward selection endpoints aligned', () => {
    const word = { text: 'speling', start: 4, end: 11 }
    expect(shiftSelection(word, 'spelling', 0, 3)).toEqual([0, 3])
    expect(shiftSelection(word, 'spelling', 4, 11)).toEqual([4, 12])
    expect(shiftSelection(word, 'spelling', 6, 6)).toEqual([12, 12])
    expect(shiftSelection(word, 'spelling', 12, 16)).toEqual([13, 17])
    expect(shiftSelection(word, 'short', 2, 16)).toEqual([2, 14])
  })

  it('keeps numbered and dotted corrections and drops only unusable menu items', () => {
    // A real Hunspell REP rule can produce all three from one misspelling.
    expect(parseSpellingReply('-\tinc.\t1st\tinc')).toEqual({ correct: false, suggestions: ['inc.', '1st', 'inc'] })
    expect(parseSpellingReply('-\tbad\x00item\t' + 'x'.repeat(129) + '\tمدرسة\t\u202ebad')).toEqual({
      correct: false, suggestions: ['مدرسة']
    })
    expect(parseSpellingReply('+')).toEqual({ correct: true, suggestions: [] })
    expect(parseSpellingReply('?\tword')).toBeNull()
    expect(parseSpellingReply('-' + '\tword'.repeat(7))).toBeNull()
  })

  it('locates a fixed runtime beside the archive instead of using PATH', () => {
    const root = resolve('fixture')
    expect(spellingDir(join(root, 'app.asar/out/main/index.js'))).toBe(join(root, 'spelling'))
    expect(spellingDir(join(root, 'out/main/index.js'))).toBe(join(root, 'node_modules/.cache/faibots-spelling/runtime'))
  })

  it('rejects invalid words and handles an unavailable worker without leaking text', async () => {
    const service = createSpelling(join(tmpdir(), randomUUID()))
    for (const word of ['hi\ne.hello', 'two words', 'sk-test-456', 'a'.repeat(65), 'hi\r', 'x\0y', 'العربية\tEnglish', null, {}]) {
      expect(wordLanguage(word)).toBeUndefined()
    }
    expect(await service.check([])).toBeNull()
    expect(await service.check(Array(SPELLING_BATCH + 1).fill('word'))).toBeNull()
    expect(await service.check(['speling'])).toBeNull()
    expect(await service.suggest('مدرسة')).toBeUndefined()
    service.dispose()
  })
})
