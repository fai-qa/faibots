// Build first, then run with an existing Electron runtime via FAIBOTS_SMOKE_ELECTRON.
// Real renderer and settings IPC; synthetic messages, no model or personal profile.
const assert = require('node:assert/strict')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')
const { mkdtempSync, readFileSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')

const root = resolve(__dirname, '..')
const targets = {
  heading: 'section[aria-label="fai"] h1',
  botMessage: '#entry-theme-bot [data-entry-text]',
  userMessage: '#entry-theme-user [data-entry-text]',
  composer: 'textarea[aria-label="Message fai"]',
  trailHeading: '.trail-unit .ui-atrc__task',
  trailStep: '.trail-unit .ui-atrc__title',
  approvalTitle: '.trail-unit .ui-apc__title',
  approvalDescription: '.trail-unit .ui-apc__desc',
  approvalCommand: '.trail-unit [aria-label="Command"]'
}

async function until(check, description, timeout = 15_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    if (await check()) return
    await delay(60)
  }
  throw new Error('Timed out: ' + description)
}

// Executed in Chromium so colors include actual cascade, inheritance and alpha.
function measure(selectors) {
  const parse = value => {
    const channels = value.match(/[\d.]+/g)?.map(Number)
    if (!channels || !/^rgba?\(/.test(value)) throw new Error('Unsupported measured color: ' + value)
    return [...channels.slice(0, 3), channels[3] ?? 1]
  }
  const over = (front, back) => front.slice(0, 3).map((v, i) => v * front[3] + back[i] * (1 - front[3]))
  const background = element => {
    const chain = []
    for (let node = element; node; node = node.parentElement) chain.unshift(node)
    return chain.reduce((base, node) => over(parse(getComputedStyle(node).backgroundColor), base), [255, 255, 255])
  }
  const luminance = color => color.map(v => v / 255).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
  return Object.fromEntries(Object.entries(selectors).map(([name, selector]) => {
    const node = document.querySelector(selector)
    if (!node) throw new Error('Missing theme target: ' + selector)
    const style = getComputedStyle(node)
    const bg = background(node)
    const fg = over(parse(style.color), bg)
    const a = luminance(fg), b = luminance(bg)
    return [name, { color: style.color, background: bg, contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }]
  }))
}

function runDesktop() {
  const { app, shell } = require('electron')
  const profile = process.argv.at(-1)
  assert(profile.startsWith(join(tmpdir(), 'faibots-theme-')))
  assert(process.argv.includes(`--user-data-dir=${profile}`))
  useProfile(app, profile)
  app.setAsDefaultProtocolClient = () => { throw new Error('Theme fixture must not register protocols') }
  shell.openExternal = async () => { throw new Error('Theme fixture must not open external links') }
  delete process.env.ELECTRON_RENDERER_URL
  app.once('browser-window-created', (_event, win) => {
    const view = win.webContents
    const evaluate = code => view.executeJavaScript(code)
    const invoke = (channel, args) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(args)})`)
    const receipt = { productionRenderer: true, disposableProfile: true, modelUsed: false, cases: [] }
    view.once('did-finish-load', async () => {
      try {
        await until(() => evaluate('Boolean(document.querySelector(\'textarea[aria-label="Message fai"]\'))'), 'chat startup')
        view.debugger.attach('1.3')
        const chief = (await invoke('bots:list')).find(bot => bot.isPrimary)
        const conv = await invoke('conv:open-dm', { botId: chief.id })
        const at = Date.now()
        const base = { conversationId: conv.id, mentions: [], mentionsEveryone: false, attachments: [], isStreaming: false, createdAt: at, updatedAt: at }
        const rows = [
          { id: 'theme-user', kind: 'message', author: { kind: 'user' }, text: 'Review the launch checklist.' },
          { id: 'theme-bot', kind: 'message', text: 'The checklist is ready. I will ask before changing files.' },
          { id: 'theme-read', kind: 'tool-call', text: '', toolCall: { callId: 'theme-read', toolName: 'read_file', title: 'Read a file', input: { path: 'checklist.md' }, status: 'done', resultText: 'Fictional launch checklist' } },
          { id: 'theme-shell', kind: 'tool-call', text: '', toolCall: { callId: 'theme-shell', toolName: 'shell', title: 'Running a command', input: { command: 'npm test' }, status: 'running' } },
          { id: 'theme-approval', kind: 'approval', text: 'Run the checklist tests.', approval: { approvalId: 'theme-approval', toolName: 'shell', summary: 'Run the checklist tests.', input: { command: 'npm test' }, status: 'pending' } }
        ]
        rows.forEach((row, i) => view.send('conv:entry', { entry: { ...base, author: { kind: 'bot', botId: chief.id }, ...row, seq: i + 1 } }))
        await until(() => evaluate('Boolean(document.querySelector(".trail-unit .ui-apc__title"))'), 'fixture messages and approval')
        await evaluate('document.querySelector(\'textarea[aria-label="Message fai"]\').focus()')
        await view.insertText('An unsent draft stays readable too.')

        const failures = []
        // Change the system media while system mode is already active, then prove explicit overrides.
        const modes = [['system', 'light'], ['system', 'dark'], ['light', 'dark'], ['dark', 'light'], ['system', 'light']]
        for (const [theme, system] of modes) {
          await invoke('settings:update', { theme })
          await view.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [
            { name: 'prefers-color-scheme', value: system },
            { name: 'prefers-reduced-motion', value: 'reduce' }
          ] })
          const dark = theme === 'dark' || (theme === 'system' && system === 'dark')
          await until(() => evaluate(`document.documentElement.classList.contains('dark')===${dark}`), theme + '/' + system)
          // A fixed sleep can hide the first frame of unreadable approval text.
          // Reduced motion must switch the prompt and its background together.
          assert.equal(await evaluate(`['.ui-apc__title', '.ui-apc__desc', '[aria-label="Command"]'].every(selector => {
            const style = getComputedStyle(document.querySelector(selector))
            return style.transitionProperty === 'none' || style.transitionDuration === '0s'
          })`), true, 'Approval text does not transition in reduced motion mode')
          const colors = await evaluate(`(${measure.toString()})(${JSON.stringify(targets)})`)
          const label = `${receipt.cases.length + 1}-${theme}-system-${system}`
          const filename = `${label}.png`
          writeFileSync(join(profile, filename), (await view.capturePage()).toPNG())
          receipt.cases.push({ theme, system, dark, screenshot: filename, colors })
          for (const [name, color] of Object.entries(colors)) {
            if (color.contrast < 4.5) failures.push(`${label}: ${name} contrast ${color.contrast.toFixed(2)} < 4.5`)
          }
          const pane = await evaluate('getComputedStyle(document.querySelector(\'section[aria-label="fai"]\')).backgroundColor')
          assert.equal(pane, dark ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)', 'Chat surface follows the effective theme')
          assert.equal(await evaluate('document.querySelector(\'textarea[aria-label="Message fai"]\').value'), 'An unsent draft stays readable too.')
        }
        receipt.failures = failures
        writeFileSync(join(profile, 'theme-proof.json'), JSON.stringify(receipt, null, 2))
        assert.deepEqual(failures, [], 'Every sampled chat/control text must meet 4.5:1 contrast')
        view.debugger.detach()
        finishSmoke(app)
      } catch (error) {
        writeFileSync(join(profile, 'theme-failure.json'), JSON.stringify({ error: String(error), receipt }, null, 2))
        console.error(error)
        app.exit(1)
      }
    })
  })
  import(pathToFileURL(join(root, 'out/main/index.js')).href).catch(error => { console.error(error); app.exit(1) })
}

async function runSmoke() {
  assert.equal(process.platform, 'win32')
  const profile = mkdtempSync(join(tmpdir(), 'faibots-theme-'))
  console.log('Theme test profile: ' + profile)
  await runElectron(__filename, profile, [profile], { timeout: 90_000 })
  const proof = JSON.parse(readFileSync(join(profile, 'theme-proof.json'), 'utf8'))
  console.log(JSON.stringify({ status: 'passed', profile, cases: proof.cases.map(row => ({ theme: row.theme, system: row.system, minimumContrast: Math.min(...Object.values(row.colors).map(color => color.contrast)) })) }))
}

if (process.versions.electron) runDesktop()
else runSmoke().catch(error => { console.error(error); process.exitCode = 1 })
