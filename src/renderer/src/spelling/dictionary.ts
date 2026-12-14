import { wordLanguage } from '@shared/spelling'
import { toast } from '../store/ui'
import { wordKey } from './words'

const key = 'faibots.spelling.v1'
interface Dictionary { enabled: boolean; words: string[] }

function read(): Dictionary {
  try {
    const stored = JSON.parse(localStorage.getItem(key) ?? '{}')
    return {
      enabled: stored.enabled !== false,
      words: Array.isArray(stored.words) ? stored.words.filter((word: unknown) => wordLanguage(word)) : []
    }
  } catch { return { enabled: true, words: [] } }
}

let dictionary = read()
const listeners = new Set<() => void>()
export const personalDictionary = {
  get: () => dictionary,
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  enable(enabled: boolean) { save({ ...dictionary, enabled }) },
  change(word: string, learn: boolean) {
    if (!wordLanguage(word)) return
    const words = dictionary.words.filter(item => wordKey(item) !== wordKey(word))
    if (learn) words.push(word)
    save({ ...dictionary, words: words.sort((a, b) => a.localeCompare(b)) })
  }
}

function save(next: Dictionary) {
  try {
    localStorage.setItem(key, JSON.stringify(next))
  } catch {
    toast('Could not save your spelling preferences on this device.', 'error')
    return
  }
  dictionary = next
  for (const listener of listeners) listener()
}
