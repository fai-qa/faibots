/** Offsets use UTF-16 code units, like textarea selectionStart. */
export type ComposerTrigger = { kind: '@' | '/' | '$'; start: number; end: number; query: string }

/** Bound work per edit. Never truncate away an opening fence or quote to guess the context. */
export const MAX_TRIGGER_OFFSET = 32_768
const MAX_QUERY = 96
const QUOTES: Record<string, string> = { '"': '"', "'": "'", '“': '”', '‘': '’', '«': '»', '「': '」', '『': '』' }
const SHELL_LINE = /^ {0,3}(?:[$#>]\s+)?(?:echo|printf|unset|cd|ls|cat|cp|mv|rm|mkdir|chmod|sudo|curl|grep|write-host|write-output|powershell|bash|sh|cmd)\s/i
const WINDOWS_SWITCH = /^\s*(?:dir|copy|xcopy|robocopy|move|del|erase|rmdir|rd|ipconfig|net|ping|tasklist|taskkill|where|set|start|chkdsk|sfc|dism|msiexec|[\w.-]+\.exe)\s/i

/** Mask literal references for both group routing and the composer. Never change the draft itself. */
export function referenceProse(text: string): string {
  let fence = ''
  let ticks = ''
  let quote = ''
  let blockQuote = false
  return text.split(/\r\n?|\n/).map(line => {
    if (fence) {
      const closing = /^ {0,3}(\x60+|~+)[ \t]*$/.exec(line)?.[1]
      if (closing && closing[0] === fence[0] && closing.length >= fence.length) fence = ''
      return ''
    }
    const opener = /^ {0,3}(\x60{3,}|~{3,})/.exec(line)?.[1]
    if (opener || !line.trim()) {
      fence = opener ?? ''
      blockQuote = false
      ticks = quote = ''
      return ''
    }
    if (/^ {0,3}>/.test(line)) blockQuote = true
    if (blockQuote || /^(?: {4}|\t)/.test(line) || SHELL_LINE.test(line)) return ''

    let brackets = 0
    return line.replace(/\\.|\x60+|["'“”‘’«»「」『』\[\]@$/]/gu, (part: string, offset: number) => {
      if (part[0] === '\\') return /[@$/]/.test(part) ? ' ' : part
      if (part[0] === '\x60' && !quote) {
        // Markdown spans close only on an equal-length backtick run.
        if (!ticks) ticks = part
        else if (ticks === part) ticks = ''
      } else if (!ticks) {
        const prev = line[offset - 1] ?? ''
        const next = line[offset + 1] ?? ''
        const apostrophe = /['’]/.test(part) && /[\p{L}\p{N}]/u.test(prev) && /[\p{L}\p{N}]/u.test(next)
        if (quote) {
          if (part === quote && !apostrophe) quote = ''
        } else if (QUOTES[part] && (!/['"]/.test(part) || !/[\p{L}\p{N}]/u.test(prev))) {
          quote = QUOTES[part]!
        } else if (part === '[') brackets++
        else if (part === ']' && brackets) brackets--
      }
      return (ticks || quote || brackets) && /[@$/]/.test(part) ? ' ' : part
    })
  }).join('\n')
}

/** A whole prose token, never an address component, filename or shorter handle prefix. */
export function referenceBoundaries(text: string, start: number, end: number): boolean {
  if (start && !/\s/.test(text[start - 1]!)) {
    if (!/[(,;،؛؟。，、！？]/u.test(text[start - 1]!)) return false
    // Even a comma or parenthesis can sit inside a URL or Markdown destination.
    for (let i = start - 2; i >= 0 && !/\s/.test(text[i]!); i--) {
      if (start - i > 160 || /[\]/\\:=&#?]/.test(text[i]!)) return false
    }
  }
  if (end === text.length) return true
  const after = text[end]!
  if (/[.:?]/.test(after)) return end + 1 === text.length || /[\s).,!?،؛؟]/u.test(text[end + 1]!)
  return /[\s),;!،؛؟。，、！？…]/u.test(after)
}

function inProse(text: string, start: number, end: number): boolean {
  if (!referenceBoundaries(text, start, end)) return false
  if (text[start] === '$') {
    const line = text.slice(text.lastIndexOf('\n', start) + 1, start)
    // A value assignment, a PowerShell expression or a shell pipeline.
    if (/(?:[=|&+]|=>)\s*$/.test(line) ||
        /^\s*(?:\$\w+\s*[-=.\[]|(?:const|let|var|return|export|set|function)\s+$|(?:if|foreach|param)\s*\(|(?:get|set|new|remove|invoke|write|read|test|select|add)-[a-z]+\s)/i.test(line)) return false
  }
  return referenceProse(text.slice(0, end)).endsWith(text.slice(start, end))
}

/** Caller owns input provenance, selection state and composition events. */
export function composerTrigger(text: string, caret: number): ComposerTrigger | undefined {
  if (!Number.isInteger(caret) || caret < 1 || caret > text.length || caret > MAX_TRIGGER_OFFSET) return
  const match = /([@/$])([\p{L}\p{M}\p{N}_-]*)$/u.exec(text.slice(Math.max(0, caret - MAX_QUERY - 1), caret))
  if (!match) return
  const kind = match[1] as ComposerTrigger['kind']
  const query = match[2]!
  const start = caret - match[0].length
  if (query && !/^[\p{L}\p{N}]/u.test(query)) return
  if (kind !== '@' && /^\p{N}/u.test(query)) return
  if (kind === '/' && WINDOWS_SWITCH.test(text.slice(text.lastIndexOf('\n', start) + 1, start))) return
  if (kind === '$' && (/^[A-Z0-9_]+$/.test(query) || query.includes('_') || /^(?:env|home|path|pwd|args|null|true|false|this|global|script)$/i.test(query))) return
  if (kind === '/' && (/^(?:usr|etc|var|tmp|opt|dev|bin|sbin|lib|proc|root|home|users|mnt|volumes|windows|applications)$/i.test(query) ||
    /\p{N}\s*$/u.test(text.slice(Math.max(0, start - 16), start)))) return
  if (!inProse(text, start, caret)) return
  return { kind, start, end: caret, query }
}

/** Verify the exact selected span again after edits. No case folding or name-based rebinding. */
export function isComposerToken(text: string, start: number, token: string): boolean {
  const end = start + token.length
  if (!Number.isInteger(start) || start < 0 || end > MAX_TRIGGER_OFFSET || token.length > MAX_QUERY + 1) return false
  if (!/^[@$][\p{L}\p{N}][\p{L}\p{M}\p{N}_-]*$/u.test(token) || !text.startsWith(token, start)) return false
  if (/^\$[A-Z\p{N}_]+$/u.test(token)) return false
  return inProse(text, start, end)
}
