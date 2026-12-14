import { spawn } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { SPELLING_BATCH, wordLanguage } from '@shared/spelling'

export function spellingDir(entry = fileURLToPath(import.meta.url)): string {
  const root = resolve(dirname(entry), '../..')
  return root.endsWith('.asar') ? join(dirname(root), 'spelling') : join(root, 'node_modules/.cache/faibots-spelling/runtime')
}

type Reply = { correct: boolean; suggestions: string[] }
type Batch = { count: number; replies: Reply[]; finish: (result: Reply[] | null) => void }

export function parseSpellingReply(line: string): Reply | null {
  const [status, ...items] = line.split('\t')
  if ((status !== '+' && status !== '-') || items.length > 6) return null
  // Hunspell can suggest abbreviations and ordinals. One unusable menu
  // label must not discard other corrections or the next queued word.
  const suggestions = items.filter(text => /^[\p{L}\p{M}\p{Nd}.'’ -]{1,128}$/u.test(text) && /[\p{L}\p{Nd}]/u.test(text))
  return { correct: status === '+', suggestions }
}

/** Lazy, window-scoped helper. All words travel over an anonymous pipe, never
 * the command line. No user profile, connector configuration or model keys. */
function start(directory: string) {
  const child = spawn(join(directory, 'faibots-spelling.exe'), [], {
    cwd: directory, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
    env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR }
  })
  const pending: Batch[] = []
  const output = createInterface({ input: child.stdout, crlfDelay: Infinity })
  let closed = false
  let timeout: NodeJS.Timeout
  function dispose() {
    if (closed) return
    closed = true
    clearTimeout(timeout)
    output.close()
    child.stdin.destroy()
    child.kill()
    for (const item of pending.splice(0)) item.finish(null)
  }
  function deadline() {
    clearTimeout(timeout)
    timeout = setTimeout(dispose, pending.length ? 8_000 : 90_000)
    timeout.unref()
  }
  child.once('error', dispose)
  child.once('exit', dispose)
  child.stdin.once('error', dispose)
  child.stdout.once('error', dispose)
  output.on('line', line => {
    const batch = pending[0]
    const reply = parseSpellingReply(line)
    if (!batch || !reply) return dispose()
    batch.replies.push(reply)
    if (batch.replies.length === batch.count) {
      pending.shift()
      batch.finish(batch.replies)
      deadline()
    }
  })
  return {
    get closed() { return closed },
    dispose,
    request(words: string[], suggest: boolean): Promise<Reply[] | null> {
      if (closed || pending.length >= 4) return Promise.resolve(null)
      return new Promise(resolve => {
        pending.push({ count: words.length, replies: [], finish: resolve })
        if (pending.length === 1) deadline()
        child.stdin.write(words.map(word =>
          wordLanguage(word)! + (suggest ? '?' : '.') + word.replaceAll('’', "'") + '\n').join(''))
      })
    }
  }
}

export function createSpelling(directory = spellingDir()) {
  let active: ReturnType<typeof start> | undefined
  async function run(words: string[], suggest: boolean) {
    if (!Array.isArray(words) || !words.length || words.length > SPELLING_BATCH ||
        !words.every(word => wordLanguage(word))) return null
    if (!active || active.closed) active = start(directory)
    return active.request(words, suggest)
  }
  return {
    async check(words: string[]) {
      const results = await run(words, false)
      return results && words.filter((_, index) => !results[index]!.correct)
    },
    async suggest(word: string) {
      return (await run([word], true))?.[0]
    },
    dispose() { active?.dispose() }
  }
}
