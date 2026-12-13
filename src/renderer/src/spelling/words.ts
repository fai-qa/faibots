import { wordLanguage } from '@shared/spelling'

export interface Word {
  start: number
  end: number
  text: string
}

export const wordKey = (word: string) => word.toLowerCase().replaceAll('’', "'").replace(/[\u0640\u064b-\u0652\u0670]/g, '')
const vocabulary = new Set(['fai', 'faibots', 'codex', 'openai', 'chatgpt', 'mcp', 'whisper', 'xlsx', 'pptx', 'docx'])
// Never suggest saving credentials to persistent vocabulary. Suppress the
// whole entry on a likely assignment, including wrapped values and tables.
const sensitive = /\b(?:api[_ -]?key|(?:access|refresh)[_ -]?token|client[_ -]?secret|password|authorization|secret|token)[*_"'`~ \t]*(?:[:=|]|\r?\n)|\b(?:bearer\s+|sk-[a-z0-9-]{6,}|gh[pousr]_)/i

// Work only around the visible portion of long drafts. Look back for fences,
// never run the word tokenizer over the entire pasted document.
export const CHECK_RADIUS = 6_400
const fences = /^ {0,3}(`{3,}|~{3,})[^\n]*/gm
function fenceAfter(fence: string, marker: string, line: string) {
  return !fence ? marker : marker.startsWith(fence) && line.trim() === marker ? '' : fence
}

/** Keep UTF-16 positions for native selection and ranges, including after emoji.
 * Consume a whole technical token before looking for words inside punctuation. */
export function writingWords(value: string, near = 0): Word[] {
  const words: Word[] = []
  if (sensitive.test(value)) return words
  const lower = Math.max(0, near - CHECK_RADIUS), upper = near + CHECK_RADIUS
  const lineStart = value.lastIndexOf('\n', lower - 1) + 1
  const startAt = lower - lineStart > CHECK_RADIUS ? lower : lineStart
  let fence = ''
  if (startAt) {
    for (const match of value.slice(0, startAt).matchAll(fences)) fence = fenceAfter(fence, match[1]!, match[0])
  }
  for (const row of value.slice(startAt, upper).matchAll(/^.+/gm)) {
    const line = row[0]
    const offset = startAt + row.index
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1]
    if (marker) { fence = fenceAfter(fence, marker, line); continue }
    if (fence || offset + line.length < lower || /^(?: {4}|\t)/.test(line)) continue
    const partial = !row.index && startAt > lineStart
    let code = partial && value.slice(lineStart, startAt).includes('`')
    for (const part of line.matchAll(/`+|[^\s`]+/g)) {
      const token = part[0]
      if (token.startsWith('`')) { code = !code; continue }
      if ((partial && !part.index) || (upper < value.length && offset + part.index + token.length === upper)) continue
      if (code || /[@$/\\_\d]|[\p{L}]\.[\p{L}]|^#\w|[{}=]/u.test(token)) continue
      for (const match of token.matchAll(/[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu)) {
        const text = match[0]
        if (!wordLanguage(text) || vocabulary.has(wordKey(text)) || /[a-z][A-Z]|^[A-Z]{2,5}$/.test(text)) continue
        const start = offset + part.index + match.index
        words.push({ text, start, end: start + text.length })
      }
    }
  }
  return words
}

/** After a replacement preserve a caret or selection before or after the word.
 * A caret inside the corrected word lands at the end of the new spelling. */
export function shiftSelection(word: Word, replacement: string, start: number, end: number) {
  const adjust = (pos: number) => pos <= word.start ? pos : Math.max(pos, word.end) + replacement.length - word.text.length
  return [adjust(start), adjust(end)] as const
}
