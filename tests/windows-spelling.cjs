// After npm run build:spelling and npm run build. A real sandboxed renderer,
// native input and edit history, offline helper and personal profile restart.
const assert = require('node:assert/strict')
const { mkdtempSync, mkdirSync, statSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { join, resolve } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { pathToFileURL } = require('node:url')
const { useProfile, finishSmoke, runElectron } = require('./fixtures/windows-electron.cjs')

const draft = '📋 hello speling school\nمدرسة مدرررسة\n@specialisst /summarizze $writting fai faibots'
const corrected = draft.replace('speling', 'spelling').replace('مدرررسة', 'مدرسة')
const learned = 'Zorvella'
async function until(check, label) {
  const end = Date.now() + 15000
  while (Date.now() < end) {
    const result = await check()
    if (result) return result
    await delay(45)
  }
  throw new Error('Timed out waiting for ' + label)
}

async function exercise(win, stage, dir) {
  const { Menu } = require('electron')
  const view = win.webContents
  let selector = 'main textarea'
  const js = script => view.executeJavaScript('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); ' + script + ' })()')
  const field = () => js('return el?.value')
  const marks = () => js(`return Array.from(CSS.highlights.get("faibots-spelling") ?? [], r => el.value.slice(r.startOffset, r.endOffset))`)
  const expectMarks = async words => {
    try { await until(async () => JSON.stringify(await marks()) === JSON.stringify(words), 'underlined words') }
    catch (error) { console.error({ expected: words, actual: await marks(), value: await field() }); throw error }
  }
  win.show()
  win.focus()
  view.focus()
  await until(() => js('return !!el && !!window.faiSpelling'), 'writing surface')
  await js('el.focus()')
  // Exercise the production Menu built in response to actual right-clicks.
  // Drive only the final choice to avoid moving the user's pointer or sending
  // global keystrokes. Native menu roles themselves are inspected separately.
  let opened
  Menu.prototype.popup = function (options) { opened = { items: this.items, options } }
  async function choose(word, label) {
    const [x, y] = await js(`const start = el.value.indexOf(${JSON.stringify(word)})
      const range = el.createValueRange(start, start + ${word.length})
      const rect = range.getBoundingClientRect()
      range.disconnect()
      return [Math.floor(rect.left + rect.width / 2), Math.floor(rect.top + rect.height / 2)]`)
    opened = undefined
    const zoom = view.getZoomFactor()
    const point = { x: Math.round(x * zoom), y: Math.round(y * zoom) }
    for (const type of ['mouseDown', 'mouseUp']) view.sendInputEvent({ type, button: 'right', ...point, clickCount: 1 })
    const { items, options } = await until(() => opened, 'native menu for ' + word)
    assert.deepEqual(items.map(i => i.role).filter(Boolean), ['undo', 'redo', 'cut', 'copy', 'paste', 'selectall'])
    assert(Math.abs(options.x - point.x) < 3 && Math.abs(options.y - point.y) < 3, 'Popup follows app zoom')
    const item = items.find(i => i.label === label)
    assert(item?.enabled, 'Missing ' + label + ' from ' + items.map(i => i.label))
    item.click(item, win, {})
    options.callback?.()
  }
  if (stage === 'write') {
    const started = Date.now()
    view.setZoomFactor(0.8)
    await until(async () => await js('return innerWidth') > win.getContentBounds().width * 1.15, 'zoomed layout')
    await view.insertText(draft)
    await expectMarks(['speling', 'مدرررسة'])
    console.log('Mixed-language marks visible in', Date.now() - started, 'ms')
    await js('el.maxLength = el.value.length')
    await choose('speling', 'spelling')
    await until(() => js('return document.body.innerText.includes("exceed the character limit")'), 'length warning')
    assert.equal(await field(), draft)
    await js('el.removeAttribute("maxlength")')
    await choose('speling', 'spelling')
    const english = draft.replace('speling', 'spelling')
    await until(async () => await field() === english, 'English replacement')
    view.undo()
    await until(async () => await field() === draft, 'undo')
    view.redo()
    await until(async () => await field() === english, 'redo')
    await expectMarks(['مدرررسة'])
    await choose('مدرررسة', 'مدرسة')
    await until(async () => await field() === corrected, 'Arabic replacement')
    await js('el.setSelectionRange(el.value.length, el.value.length)')
    await view.insertText(' ' + learned)
    await expectMarks([learned])
    await choose(learned, 'Learn Spelling')
    await expectMarks([])
    await until(() => js('return localStorage.getItem("faibots.ui.v1")?.includes("Zorvella")'), 'saved draft')
    // On a compact desktop, focusing the composer dismisses the floating
    // details panel. Open it explicitly before testing its separate editor.
    await js(`document.querySelector('button[aria-label^="Toggle details"][aria-expanded="false"]')?.click()`)
    selector = 'textarea[aria-label=Soul]'
    await until(() => js('return !!el'), 'bot instruction editor')
    await js('el.focus(); el.select(); el.scrollIntoView({block: "center"})')
    await view.insertText('speling')
    await expectMarks(['speling'])
    await choose('speling', 'spelling')
    await until(async () => await field() === 'spelling', 'bot instructions')
    await js('el.blur()')
    const chat = await js('return window.faibots.invoke("bots:list").then(bots => window.faibots.invoke("conv:open-dm", {botId: bots.find(b=>b.isPrimary).id}))')
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(join(dir, 'faibots.db'))
    db.prepare('insert into entries (id,conversation_id,seq,kind,author,text,attachments,meta,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?)')
      .run('original', chat.id, 1, 'message', JSON.stringify({kind:'user'}), 'speling', '[]', '{}', Date.now(), Date.now())
    const work = require('node:crypto').randomUUID()
    db.prepare('insert into entries (id,conversation_id,seq,kind,author,text,attachments,meta,client_nonce,created_at,updated_at) values (?,?,?,?,?,?,?,?,?,?,?)')
      .run('assignment', chat.id, 2, 'message', JSON.stringify({kind:'user'}), 'Answer for work ' + work + ' (Report): yes',
        '[]', '{}', 'work-' + work + '-1', Date.now(), Date.now())
    db.close()
    view.setZoomFactor(1)
  } else {
    assert.equal(await field(), corrected + ' ' + learned)
    const edit = 'document.querySelector(\'#entry-original button[aria-label="Edit text as a new message"]\')'
    await until(() => js(`return !!${edit}`), 'message action')
    await until(() => js('return !!document.querySelector("#entry-assignment button[aria-label=Copy]")'), 'work response')
    assert.equal(await js(`return document.querySelector('#entry-assignment button[aria-label="Edit text as a new message"]') === null`),
      true, 'A generated assignment reply must not turn into a fresh instruction with its internal id')
    await js(edit + '.click()')
    await until(() => js('return document.body.innerText.includes("current draft")'), 'existing draft protected')
    assert.equal(await field(), corrected + ' ' + learned)
    await js('el.setSelectionRange(el.value.length, el.value.length)')
    await view.insertText(' speling')
    await expectMarks(['speling'])
    await js('document.querySelector("button[aria-label=Settings]").click()')
    await until(() => js('return !!document.querySelector("section[aria-label=Spelling] summary")'), 'general settings')
    await js('document.querySelector("section[aria-label=Spelling] summary").click()')
    await js('document.querySelector(\'button[aria-label="Remove Zorvella from dictionary"]\').click()')
    await js('document.querySelector(\'button[aria-label="Close settings"]\').click()')
    await until(() => js('return !!el'), 'restored draft')
    await js('el.focus()')
    await expectMarks([learned, 'speling'])
    await js('el.select()')
    await view.insertText('العربيه جميلة مدرسة hello')
    await expectMarks(['العربيه'])
    assert.equal(await js('return getComputedStyle(el).direction'), 'rtl')
    await choose('العربيه', 'العربية')
    await until(async () => await field() === 'العربية جميلة مدرسة hello', 'RTL correction')
    await expectMarks([])
    await js('el.select()')
    view.delete()
    await until(async () => await field() === '', 'empty draft')
    await js(edit + '.click()')
    await until(async () => await field() === 'speling', 'edit a copy')
    await expectMarks(['speling'])
    await choose('speling', 'spelling')
    await until(async () => await field() === 'spelling', 'edited message')
    assert.equal(await js('return document.querySelector("#entry-original [data-entry-text]").innerText.trim()'), 'speling')
    await js('el.setAttribute("spellcheck", "false"); el.select()')
    await view.insertText('speling')
    await expectMarks([])
    assert.equal(await js('return window.faiSpelling.check(["foo\\nbar"])'), null)
  }
}

async function run() {
  const archive = process.env.FAIBOTS_SMOKE_ASAR
  if (!process.versions.electron) {
    if (archive) assert(archive.endsWith('.asar') && statSync(archive).isFile(), 'Expected a packaged application archive')
    const dir = mkdtempSync(join(tmpdir(), 'spelling-'))
    mkdirSync(join(dir, 'workspaces'))
    for (const stage of ['write', 'restart']) await runElectron(__filename, dir, [dir, stage], { stage, timeout: 65000 })
    return
  }
  const { app, shell } = require('electron')
  const [dir, stage] = process.argv.slice(-2)
  useProfile(app, dir)
  app.setAsDefaultProtocolClient = () => { throw new Error('Protocol registration blocked') }
  shell.openExternal = async () => { throw new Error('External links blocked') }
  app.once('browser-window-created', (_, win) => {
    win.webContents.session.enableNetworkEmulation({ offline: true })
    win.webContents.once('did-finish-load', () => {
      exercise(win, stage, dir).then(() => finishSmoke(app)).catch(error => { console.error(error); app.exit(1) })
    })
  })
  await import(pathToFileURL(resolve(archive || join(__dirname, '..'), 'out/main/index.js')).href)
}

run().catch(error => { console.error(error); process.exitCode = 1 })
