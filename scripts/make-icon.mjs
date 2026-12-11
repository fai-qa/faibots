/** Regenerate the desktop, installer and tray icons with the app's pinned SVG renderer. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import character from '../src/renderer/src/components/avatar/fai/character.json' with { type: 'json' }

const require = createRequire(import.meta.url)
const output = fileURLToPath(new URL('../build/', import.meta.url))
const sizes = [16, 24, 32, 48, 64, 128, 256]

function windowsIcon(images) {
  const directory = Buffer.alloc(6 + 16 * images.length)
  directory.writeUInt16LE(1, 2)
  directory.writeUInt16LE(images.length, 4)
  let offset = directory.length
  images.forEach((image, index) => {
    const entry = 6 + index * 16
    directory[entry] = directory[entry + 1] = sizes[index] % 256
    directory.writeUInt16LE(1, entry + 4)
    directory.writeUInt16LE(32, entry + 6)
    directory.writeUInt32LE(image.length, entry + 8)
    directory.writeUInt32LE(offset, entry + 12)
    offset += image.length
  })
  return Buffer.concat([directory, ...images])
}

if (!process.versions.electron) {
  const profile = mkdtempSync(join(tmpdir(), 'faibots-icon-'))
  try {
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const result = spawnSync(require('electron'), [fileURLToPath(import.meta.url), '--user-data-dir=' + profile], { env, stdio: 'inherit', windowsHide: true })
    if (result.error) throw result.error
    process.exitCode = result.status ?? 1
  } finally {
    rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 })
  }
} else {
  const { app, BrowserWindow } = require('electron')
  app.disableHardwareAcceleration()
  app.whenReady().then(async () => {
    const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true } })
    await window.loadURL('about:blank')
    const paths = character.upper + ' ' + character.lower
    const eyes = character.eyes.map(({ cx, cy }) => '<ellipse cx="' + cx + '" cy="' + cy + '" rx="11" ry="12"/>').join('')
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="512" height="512">
      <defs><linearGradient id="pearl" x2=".7" y2="1"><stop stop-color="white"/><stop offset="1" stop-color="#afc8df"/></linearGradient></defs>
      <rect x="4" y="4" width="248" height="248" rx="58" fill="#171c23"/>
      <g transform="translate(8 7)" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <path d="${paths}" stroke="#5883a5" stroke-width="21"/>
        <path d="${paths}" stroke="url(#pearl)" stroke-width="15"/>
        <g fill="#94dcfa">${eyes}</g>
      </g></svg>`
    const url = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
    const render = async size => {
      const data = await window.webContents.executeJavaScript(`(async () => {
        const image = new Image()
        image.src = ${JSON.stringify(url)}
        await image.decode()
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = ${size}
        canvas.getContext('2d').drawImage(image, 0, 0, ${size}, ${size})
        return canvas.toDataURL('image/png').split(',')[1]
      })()`)
      return Buffer.from(data, 'base64')
    }
    mkdirSync(output, { recursive: true })
    writeFileSync(join(output, 'icon.png'), await render(512))
    writeFileSync(join(output, 'icon.ico'), windowsIcon(await Promise.all(sizes.map(render))))
    window.destroy()
    app.exit(0)
  }).catch(error => {
    console.error(error)
    app.exit(1)
  })
}
