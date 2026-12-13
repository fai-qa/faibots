import { SPELLING_BATCH, type SpellingBridge } from '@shared/spelling'
import { toast } from '../store/ui'
import { personalDictionary } from './dictionary'
import { CHECK_RADIUS, shiftSelection, wordKey, writingWords, type Word } from './words'

// The pinned Chromium supports native textarea value ranges. Keeping the real
// control preserves screen-reader, bidirectional, IME and scrolling behavior.
interface ValueRange extends AbstractRange {
  disconnect(): void
  getClientRects(): DOMRectList
}
interface Editor extends HTMLTextAreaElement {
  createValueRange(start: number, end: number): ValueRange
}
const marker = 'faibots-spelling'
const eligible = (el: EventTarget | null): el is Editor =>
  el instanceof HTMLTextAreaElement && !el.disabled && !el.readOnly &&
  el.getAttribute('spellcheck') !== 'false' && 'createValueRange' in el

function replace(el: Editor, word: Word, text: string) {
  if (el.maxLength >= 0 && el.value.length - word.text.length + text.length > el.maxLength) {
    toast('This correction would exceed the character limit. Shorten the text first.')
    return
  }
  const { selectionStart, selectionEnd, selectionDirection } = el
  const range = shiftSelection(word, text, selectionStart, selectionEnd)
  const { scrollLeft, scrollTop } = el
  el.setSelectionRange(word.start, word.end)
  // Chromium records a single undoable edit and emits the native input event.
  // setRangeText would bypass both undo history and the controlled React draft.
  if (!document.execCommand('insertText', false, text)) {
    el.setSelectionRange(selectionStart, selectionEnd, selectionDirection)
    toast('Could not replace this word. Try again.', 'error')
  } else {
    el.setSelectionRange(...range, selectionDirection)
  }
  el.scrollLeft = scrollLeft
  el.scrollTop = scrollTop
}

function hit(el: Editor, word: Word, x: number, y: number) {
  const box = el.createValueRange(word.start, word.end)
  try {
    return [...box.getClientRects()].some(rect =>
      rect.left <= x && x <= rect.right && rect.top - 3 <= y && y <= rect.bottom + 5)
  } finally { box.disconnect() }
}

export function installWriting(api: SpellingBridge) {
  let active: Editor | undefined
  let composing = false
  let revision = 0
  let timer: number
  let ranges: ValueRange[] = []
  const checked = new Map<string, boolean>()
  function clear() {
    CSS.highlights.delete(marker)
    for (const range of ranges) range.disconnect()
    ranges = []
  }

  async function paint(el: Editor, token: number) {
    const value = el.value
    const learned = new Set(personalDictionary.get().words.map(wordKey))
    const rect = el.getBoundingClientRect()
    const center = document.caretPositionFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    const near = center?.offsetNode === el ? center.offset : el.selectionEnd
    const words = writingWords(value, near).filter(word => !learned.has(wordKey(word.text)))
    const unknown = [...new Set(words.map(word => word.text))].filter(text => !checked.has(text))
    for (let i = 0; i < unknown.length; i += SPELLING_BATCH) {
      const batch = unknown.slice(i, i + SPELLING_BATCH)
      const mistakes = await api.check(batch).catch(() => null)
      if (token !== revision || value !== el.value || !el.isConnected) return
      if (!mistakes) { clear(); return }
      for (const word of batch) checked.set(word, mistakes.includes(word))
    }
    clear()
    for (const word of words) {
      if (checked.get(word.text)) ranges.push(el.createValueRange(word.start, word.end))
    }
    if (ranges.length) {
      const highlight = new Highlight(...ranges)
      highlight.type = 'spelling-error'
      CSS.highlights.set(marker, highlight)
    }
    if (checked.size > 4_096) checked.clear()
  }

  function update() {
    const token = ++revision
    window.clearTimeout(timer)
    const el = document.activeElement
    if (active !== el) {
      active = undefined
      checked.clear()
      clear()
    }
    if (!eligible(el) || composing || !el.value || !personalDictionary.get().enabled) return clear()
    active = el
    timer = window.setTimeout(() => void paint(el, token), 190)
  }

  async function menu(event: MouseEvent) {
    const el = event.target
    if (!eligible(el) || composing || !personalDictionary.get().enabled) return
    const { value } = el
    const { clientX: x, clientY: y } = event
    const point = document.caretPositionFromPoint(x, y)
    const index = point?.offsetNode === el ? point.offset : el.selectionStart
    const word = writingWords(value, index).find(item => item.start <= index && item.end >= index)
    if (!word || (el.selectionEnd !== el.selectionStart &&
        (el.selectionStart !== word.start || el.selectionEnd !== word.end))) return
    if (event.button === 2 && !hit(el, word, x, y)) return
    const learned = personalDictionary.get().words.some(text => wordKey(text) === wordKey(word.text))
    if (!learned && checked.get(word.text) === false) return
    event.preventDefault()
    const token = revision
    const result = await api.menu({ word: word.text, learned, x: Math.round(x), y: Math.round(y) }).catch(() => null)
    if (!result || token !== revision || value !== el.value || !eligible(el) || document.activeElement !== el) return
    if (result === 'learn' || result === 'forget') personalDictionary.change(word.text, result === 'learn')
    else if (typeof result === 'object') replace(el, word, result.replace)
  }

  personalDictionary.subscribe(update)
  document.addEventListener('compositionstart', () => { composing = true; update() })
  document.addEventListener('compositionend', () => { composing = false; update() })
  document.addEventListener('focusin', update)
  document.addEventListener('focusout', () => { composing = false; update() })
  document.addEventListener('input', update)
  document.addEventListener('scroll', event => {
    if (active && event.target === active && active.value.length > CHECK_RADIUS) update()
  }, true)
  document.addEventListener('contextmenu', event => void menu(event))
  // Draft restoration and editing a previous message can change the React
  // value without a native input event, even if focus never left the composer.
  document.addEventListener('faibots:draft', update)
}
