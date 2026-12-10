// Runs the production renderer and IPC twice against a disposable Windows profile.
// Set FAIBOTS_REPORT_APP_ROOT to the installer payload's app.asar to qualify the packaged build.
const assert = require('node:assert/strict')
const { spawnSync } = require('node:child_process')
const { createHash } = require('node:crypto')
const { existsSync, mkdtempSync, readFileSync, statSync, writeFileSync } = require('node:fs')
const { tmpdir } = require('node:os')
const { basename, dirname, join, resolve } = require('node:path')
const { pathToFileURL } = require('node:url')
const { renderer, until } = require('./fixtures/windows-renderer.cjs')
const { verifyReportJourney } = require('./fixtures/dashboard-report-journey.cjs')

const root = resolve(__dirname, '..')
const appRoot = process.env.FAIBOTS_REPORT_APP_ROOT ? resolve(process.env.FAIBOTS_REPORT_APP_ROOT) : root
const reportFile = (dir, mode) => join(dir, 'report-' + mode + '.json')

async function nativeRun() {
  const { app, shell } = require('electron')
  const [dir, mode] = process.argv.slice(-2)
  assert(['publish', 'reopen'].includes(mode) && dirname(resolve(dir)) === resolve(tmpdir()) && basename(dir).startsWith('faibots-report-'))
  assert(process.argv.includes('--user-data-dir=' + dir))
  app.setPath('userData', dir)
  app.setAsDefaultProtocolClient = () => { throw Error('Fixture must not register a protocol') }
  shell.openExternal = async () => { throw Error('Fixture must not open an external application') }
  delete process.env.ELECTRON_RENDERER_URL
  app.once('browser-window-created', (_, win) => {
    const view = win.webContents
    win.setSize(1340, 860)
    view.setBackgroundThrottling(false)
    view.once('did-finish-load', async () => {
      try {
        assert.equal(app.getPath('userData'), dir)
        const driver = renderer(view)
        await until(() => driver.evaluate('Boolean(document.querySelector(\'textarea[aria-label="Message fai"]\'))'), 'real desktop startup')
        view.debugger.attach('1.3')
        await view.debugger.sendCommand('Performance.enable')
        const rendererMs = async () => {
          const { metrics } = await view.debugger.sendCommand('Performance.getMetrics')
          return metrics.find(metric => metric.name === 'TaskDuration').value * 1000
        }
        const start = performance.now(), cpu = process.cpuUsage(), rendererStart = await rendererMs()
        const result = await verifyReportJourney({ ...driver, win, view, dir, mode })
        const mainCpu = process.cpuUsage(cpu)
        const receipt = { mode, electron: process.versions.electron, source: appRoot, ...result,
          elapsedMs: Math.round(performance.now()-start), mainCpuMs: Math.round((mainCpu.user+mainCpu.system)/1000),
          rendererTaskMs: Math.round(await rendererMs()-rendererStart) }
        writeFileSync(reportFile(dir, mode), JSON.stringify(receipt, null, 2))
        view.debugger.detach()
        app.exit(0)
      } catch (error) {
        console.error(error)
        try { writeFileSync(join(dir, 'failure-' + mode + '.png'), (await view.capturePage()).toPNG()) } catch {}
        app.exit(1)
      }
    })
  })
  await import(pathToFileURL(join(appRoot, 'out/main/index.js')).href)
}

function run() {
  assert.equal(process.platform, 'win32')
  const electron = process.env.FAIBOTS_SMOKE_ELECTRON || join(root, 'node_modules/electron/dist/electron.exe')
  assert(existsSync(electron), 'Use the locked Electron runtime')
  const dir = mkdtempSync(join(tmpdir(), 'faibots-report-'))
  for (const mode of ['publish','reopen']) {
    const child = spawnSync(electron, [__filename, '--user-data-dir=' + dir, dir, mode], {
      timeout: 75_000, stdio: 'inherit', windowsHide: true, env: { ...process.env, CODEX_HOME: join(dir,'codex-fixture') }
    })
    if (child.error) throw child.error
    assert.equal(child.status, 0, mode + ' failed. Evidence in ' + dir)
  }
  const [first, second] = ['publish','reopen'].map(mode => JSON.parse(readFileSync(reportFile(dir, mode), 'utf8')))
  assert.equal(first.cardId, second.cardId)
  assert.equal(first.reportId, second.reportId)
  assert.equal(first.exportSha256, second.exportSha256)
  const asarSha256 = appRoot.endsWith('.asar') && statSync(appRoot).isFile() ? createHash('sha256').update(readFileSync(appRoot)).digest('hex') : undefined
  console.log(JSON.stringify({ passed: true, profile: dir, asarSha256, publish: first, reopen: second }, null, 2))
}

if (process.versions.electron) nativeRun().catch(error => { console.error(error); require('electron').app.exit(1) })
else run()
