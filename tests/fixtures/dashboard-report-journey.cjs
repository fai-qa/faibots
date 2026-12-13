const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')
const { readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { until } = require('./windows-renderer.cjs')

const chart = 'Weekly dispatch performance'
const report = 'Dispatch review for operations'
const summary = 'Completed dispatches beat plan in week four. Review the weekly totals before the next shift.'
const csvName = 'dispatch-log.csv'
const expected = [
  ['Week 1', 40, 38], ['Week 2', 48, 46], ['Week 3', 52, 52], ['Week 4', 60, 64], ['Week 5', 64, 61]
]
const csv = ['Week,Planned,Completed,Status,Internal reference',
  'Week 1,18,17,Final,fixture-private-row', 'Week 1,22,21,Final,A',
  'Week 2,20,19,Final,B', 'Week 2,28,27,Final,C', 'Week 3,52,52,Final,D',
  'Week 4,60,64,Final,E', 'Week 5,64,61,Final,F', 'Week 5,900,900,Draft,G'].join('\r\n')
const q = value => JSON.stringify(value)

async function loadCsv(view, file) {
  const doc = await view.debugger.sendCommand('DOM.getDocument')
  const { nodeId } = await view.debugger.sendCommand('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '[role=dialog] input[type=file]' })
  assert(nodeId, 'The import dialog must expose its native file input')
  await view.debugger.sendCommand('DOM.setFileInputFiles', { nodeId, files: [file] })
}

async function checkExport({ view, click, dir, mode }) {
  const { BrowserWindow, session } = require('electron')
  const file = join(dir, 'export-' + mode + '.html')
  let state, downloadedName
  view.session.once('will-download', (_event, item) => {
    downloadedName = item.getFilename()
    item.setSavePath(file)
    item.once('done', (_event, result) => { state = result })
  })
  await click('Download HTML')
  await until(() => state, 'completed local HTML download')
  assert.equal(state, 'completed')
  assert.equal(downloadedName, report + '.html')
  const html = readFileSync(file, 'utf8')
  assert(!html.includes('fixture-private-row'))
  const offline = session.fromPartition('report-offline-' + mode)
  const attempts = []
  offline.webRequest.onBeforeRequest({ urls: ['http://*/*','https://*/*'] }, (request, done) => {
    attempts.push(request.resourceType); done({ cancel: true })
  })
  const page = new BrowserWindow({ show: false, webPreferences: { session: offline, sandbox: true, contextIsolation: true, nodeIntegration: false } })
  try {
    await page.loadFile(file)
    const content = await page.webContents.executeJavaScript(`({
      heading: document.querySelector('h1')?.textContent, summary: document.querySelector('header p')?.textContent,
      values: [...document.querySelectorAll('tbody tr')].map(row => [...row.cells].map(cell => cell.textContent)),
      scriptCount: document.scripts.length
    })`)
    assert.equal(content.heading, report)
    assert.equal(content.summary, summary)
    assert.deepEqual(content.values, expected.map(row => row.map(String)))
    assert.equal(content.scriptCount, 0)
    assert.deepEqual(attempts, [])
  } finally { page.destroy() }
  return createHash('sha256').update(html).digest('hex')
}

async function verifyReportJourney(driver) {
  const { win, view, dir, mode, evaluate, invoke, click, fill, select, route, contains } = driver
  const timing = {}
  const article = 'article[aria-label="' + chart + '"]'
  const hasChart = () => evaluate(`Boolean(document.querySelector(${q(article)}))`)
  const closeDialog = async () => {
    await click('Close')
    await until(() => evaluate("!document.querySelector('[role=dialog]')"), 'close dialog')
  }
  const snapshot = async name => {
    await evaluate('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))')
    await delay(200)
    writeFileSync(join(dir, name + '.png'), (await view.capturePage()).toPNG())
  }
  const theme = async name => {
    await click('Settings'); await click('Appearance'); await click(name)
    await until(() => evaluate(`document.documentElement.classList.contains('dark') === ${name === 'Dark'}`), name)
    await click('Close settings')
  }
  const searchChart = async () => {
    await click('Charts')
    await fill('Find cards by title', 'absent-synthetic-title')
    await contains('No cards match these filters.')
    const started = performance.now()
    await fill('Find cards by title', 'dispatch')
    await until(hasChart, 'filtered imported chart')
    assert.equal(await evaluate("document.querySelectorAll('main article').length"), 1)
    timing.filterMs = Math.round(performance.now()-started)
  }
  await route('Dashboard')
  if (mode === 'publish') {
    await click('Settings'); await click('General')
    await fill('Your name', 'Alex Morgan')
    await evaluate('document.activeElement.blur()')
    await until(async () => (await invoke('settings:get')).userName === 'Alex Morgan', 'fixture display name')
    await click('Close settings')
    const initialCards = (await invoke('dashboard:list')).map(c => c.id)
    const file = join(dir, csvName)
    writeFileSync(file, csv)
    await click('Import CSV')
    await click('Load sample data')
    await contains('Sample data · weekly-deliveries.csv')
    await contains('4 of 8 rows')
    await contains('98%')
    await contains('196 delivered of 200 planned')
    await click('Cancel')
    assert.deepEqual((await invoke('dashboard:list')).map(c => c.id), initialCards)
    await click('Import CSV')
    await fill('Paste CSV', 'Week,Planned\nW1,3')
    await click('Preview CSV')
    await contains('Chart preview')
    await click('Cancel')
    assert.deepEqual((await invoke('dashboard:list')).map(c => c.id), initialCards, 'cancelled preview must not save a card')
    await click('Import CSV')
    const started = performance.now()
    await loadCsv(view, file)
    await contains('Chart preview')
    timing.filePreviewMs = Math.round(performance.now()-started)
    await fill('Chart title', chart)
    await fill('Unit (optional)', 'dispatches')
    await click('Add filter')
    await select('Filter 1 column', '3')
    await fill('Filter 1 value', 'Final')
    const values = "Array.from([...document.querySelectorAll('[role=dialog] table')].find(t => t.caption?.textContent === 'Aggregated chart data').tBodies[0].rows, r => Array.from(r.cells, c => c.textContent))"
    await until(() => evaluate(`JSON.stringify(${values}) === ${q(JSON.stringify(expected.map(row=>row.map(String))))}`), 'correct filtered sums in preview')
    assert.deepEqual((await invoke('dashboard:list')).map(c => c.id), initialCards)
    await snapshot('csv-mapping')
    const adding = performance.now()
    await click('Publish to dashboard')
    await until(hasChart, 'saved chart on dashboard')
    timing.dashboardPublishMs = Math.round(performance.now()-adding)
  }
  await searchChart()
  const cards = (await invoke('dashboard:list')).filter(c => c.title === chart)
  assert.equal(cards.length, 1)
  const [saved] = cards
  assert.deepEqual(saved.content.points, expected.map(([label,value])=>({label,value})))
  assert.deepEqual(saved.content.series, [{ name:'Completed', values:expected.map(row=>row[2]) }])
  assert.equal(saved.content.importInfo.inputRows, 8)
  assert.equal(saved.content.importInfo.matchedRows, 7)
  assert.equal(saved.content.importInfo.source, csvName)
  assert(!JSON.stringify(saved).includes('fixture-private-row'))
  if (mode === 'publish') {
    for (const name of ['Light','Dark']) {
      await theme(name)
      await searchChart()
      await snapshot('dashboard-import-' + name.toLowerCase())
    }
    await click('Publish report')
    await fill('Report title', 'Unsaved draft')
    await click('Cancel')
    assert.deepEqual(await invoke('reports:list'), [], 'cancelled publication must not create a Library item')
    await click('Publish report')
    await fill('Report title', report)
    await fill('Executive summary (optional)', summary)
    assert.deepEqual(await invoke('reports:list'), [])
    const publishing = performance.now()
    await click('Publish to Library')
    await contains('Download HTML')
    timing.libraryPublishMs = Math.round(performance.now()-publishing)
    await closeDialog()
  }
  const reports = await invoke('reports:list')
  assert.equal(reports.length, 1)
  const full = await invoke('reports:get', { id: reports[0].id })
  assert.equal(full.title, report); assert.equal(full.summary, summary)
  assert.equal(full.cards.length, 1); assert.deepEqual(full.cards[0].content, saved.content)
  const openLibraryReport = async () => {
    await route('Library')
    await click('Reports')
    await fill('Search library', 'dispatch review')
    const start = performance.now()
    await click(report)
    await contains('Download HTML')
    await until(() => evaluate("Boolean(document.querySelector('iframe[title=\"Report page preview\"]')?.srcdoc.includes('Week 5'))"), 'saved HTML report preview')
    timing.libraryOpenMs = Math.round(performance.now()-start)
  }
  await openLibraryReport()
  if (mode === 'publish') {
    await snapshot('library-report-dark')
    await closeDialog(); await theme('Light'); await openLibraryReport()
    await snapshot('library-report-light')
    await closeDialog(); await route('Dashboard'); win.setSize(900,600)
    await until(() => evaluate('innerWidth <= 900'), 'minimum supported window')
    await searchChart()
    assert(await evaluate('document.documentElement.scrollWidth <= innerWidth'), 'minimum-width dashboard must fit')
    await snapshot('dashboard-import-narrow')
    await evaluate(`document.querySelector(${q(article)}).scrollIntoView({block:'start'})`)
    await snapshot('dashboard-chart-narrow')
    await openLibraryReport()
    assert(await evaluate("(() => { const r=document.querySelector('[role=dialog]').getBoundingClientRect(); return r.left>=0 && r.right<=innerWidth && r.bottom<=innerHeight })()"), 'minimum-width report must fit')
    await snapshot('library-report-narrow')
  }
  const exportSha256 = await checkExport(driver)
  if (mode === 'publish') {
    await require('./office-export.cjs').verifyFiles(driver, 'offline-report',
      ['Dispatch review', 'Week 4', '64', 'Planned', 'Completed'], /fixture-private-row|Internal reference/, true)
  }
  return { cardId:saved.id, reportId:full.id, exportSha256, ...timing }
}

module.exports = { verifyReportJourney }
