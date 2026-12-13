export const SPELLING_BATCH = 192

/** Only individual words can reach the spelling pipe. No delimiters, paths or markup. */
export function wordLanguage(word: unknown): 'a' | 'e' | undefined {
  if (typeof word !== 'string' || word.length < 2 || word.length > 64) return
  if (/^[a-z]+(?:['’][a-z]+)*$/i.test(word)) return 'e'
  if (/^[\u0621-\u063a\u0641-\u064a\u0671][\u0621-\u063a\u0640-\u065f\u0670\u0671]+$/.test(word)) return 'a'
}

export type Correction = { replace: string } | 'learn' | 'forget' | null
export type SpellingMenu = { word: string; learned: boolean; x: number; y: number }

export interface SpellingBridge {
  /** A null result means the engine is unavailable. Do not mark every word wrong. */
  check(words: string[]): Promise<string[] | null>
  menu(request: SpellingMenu): Promise<Correction>
}
