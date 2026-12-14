// Base direction for a label or paragraph. Numbers, punctuation and combining marks
// do not decide which end of a bilingual line comes first. Keep logical text intact.
const strong = /[\p{L}\u061c\u200e\u200f]/u
const rtl = /[\u0590-\u08ff\u200f\ufb1d-\ufdff\ufe70-\ufefc\u{1e900}-\u{1e95f}\u{1ee00}-\u{1eeff}]/u

export function startsRtl(text: string): boolean {
  const first = strong.exec(text)
  return !!first && rtl.test(first[0])
}

/** Word's run-level override is undefined on text containing letters of both directions. */
export function wordRunDirection(text: string): true | undefined {
  if (!startsRtl(text)) return undefined
  for (const char of text) if (strong.test(char) && !rtl.test(char)) return undefined
  return true
}
