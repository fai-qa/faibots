const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { renderer, until, captureRendered } = require('./windows-renderer.cjs')

// Observe the actual tray menu before any post-launch preference change can refresh it.
function observeTray(Tray) {
  const setMenu = Tray.prototype.setContextMenu
  let first
  Tray.prototype.setContextMenu = function (menu) {
    first ??= menu
    return setMenu.call(this, menu)
  }
  return () => first
}

async function checkVisibility({ main, popup, profile, restore, getTray }) {
  const { Menu } = require('electron')
  const view = main.webContents
  const { click, route, evaluate, invoke } = renderer(view)
  const ready = async () => {
    const launcher = await until(popup, 'pinned launcher')
    const panel = code => launcher.webContents.executeJavaScript(code)
    await until(() => panel('document.querySelector(".status")?.textContent === "Ready"'), 'idle fai')
    assert(!launcher.isFocused())
    assert.deepEqual((await panel('window.faiCompanion.state()')).items, [])
    assert(await panel('window.faiCompanion.open("idle").then(()=>false,()=>true)'), 'idle has no chat access')
    return { launcher, panel }
  }
  if (restore) {
    const items = getTray().getMenuItemById('show-fai').submenu.items
    assert.deepEqual(items.map(item => item.checked), [true, false, false], 'tray reflects saved Always before changes')
    await ready()
    items[1].click({}, main, view)
    await until(() => !popup(), 'tray switches idle launcher back to activity mode')
    return
  }
  assert(!popup(), 'no automatic pin on a fresh profile')
  main.show()
  view.setBackgroundThrottling(false)
  await click('Settings')
  await route('Background & routines')
  const selected = label => until(() => evaluate(`document.querySelector('[aria-label="Show fai on desktop"] [aria-checked="true"]')?.textContent === ${JSON.stringify(label)}`), label)
  await selected('During activity')
  await click('Always')
  await selected('Always')
  const { launcher, panel } = await ready()
  writeFileSync(join(profile, 'show-fai.png'), await captureRendered(view, 'Show fai settings'))
  writeFileSync(join(profile, 'fai-ready.png'), await captureRendered(launcher.webContents, 'Ready launcher'))
  main.minimize()
  await until(() => main.isMinimized(), 'main minimized')
  assert(launcher.isVisible())
  await panel('document.querySelector(".activity").click()')
  await until(() => main.isVisible() && !main.isMinimized(), 'idle click restores minimized window')
  await selected('Always') // No navigation away from the current page.
  await panel(`document.querySelector('[aria-label="Hide fai on desktop"]').click()`)
  await selected('Off')
  assert(launcher.isDestroyed())
  assert.equal((await invoke('settings:get')).background.activityPreviews, true)
  await click('Always')
  const again = await ready()
  const original = Menu.prototype.popup
  let menu
  try {
    Menu.prototype.popup = function (opts) {
      this.once('menu-will-show', () => { menu = this })
      return original.call(this, opts)
    }
    const at = { x: 36, y: 49, button: 'right', clickCount: 1 }
    const sender = again.launcher.webContents
    sender.sendInputEvent({ type: 'mouseDown', ...at })
    sender.sendInputEvent({ type: 'mouseUp', ...at })
    await until(() => menu, 'right-click on floating fai')
    assert.equal(menu.getMenuItemById('show-fai-always').checked, true)
    menu.closePopup(again.launcher)
    menu.getMenuItemById('show-fai-auto').click({}, again.launcher, sender)
    await selected('During activity')
    assert(!popup())
  } finally { Menu.prototype.popup = original }
  await click('Always')
  const pinned = await ready()
  pinned.launcher.close()
  await selected('Off')
  const [width, height] = main.getSize()
  main.setSize(900, 650)
  await until(() => evaluate('innerWidth <= 902'), 'compact settings width')
  assert(await evaluate(`[...document.querySelectorAll('[aria-label="Show fai on desktop"] button')].every(b => {
    const r = b.getBoundingClientRect()
    return r.width > 0 && r.left >= 0 && r.right <= innerWidth && b.scrollWidth <= b.clientWidth
  })`), 'no clipping at the minimum window width')
  writeFileSync(join(profile, 'show-fai-compact.png'), await captureRendered(view, 'Compact settings'))
  main.setSize(width, height)
  await click('During activity')
  await selected('During activity')
  await click('Close settings')
  view.setBackgroundThrottling(true)
}

module.exports = { observeTray, checkVisibility }
