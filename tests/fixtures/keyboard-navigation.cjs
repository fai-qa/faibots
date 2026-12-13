const assert = require('node:assert/strict')

async function verifyKeyboardNavigation({ win, evaluate, key, until, click, clickSelector, invoke }) {
  const details = 'aside[aria-label="Details"]'
  const toggle = 'button[aria-label^="Toggle details"]'
  const hasDetails = () => evaluate(`Boolean(document.querySelector('${details}'))`)
  const focus = (selector) => evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`)
  const originalDetails = await hasDetails()
  const originalTheme = (await invoke('settings:get')).theme

  win.setSize(900, 600)
  await until(() => evaluate('innerWidth < 1180'), 'floating details width')
  if (await hasDetails()) await clickSelector('button[aria-label="Close details"]')
  await focus(toggle)
  await key('b', 'KeyB', 66, 3)
  await until(() => evaluate("document.activeElement.getAttribute('aria-label') === 'Close details'"), 'floating inspector initial focus')
  await key('Escape', 'Escape', 27)
  await until(() => evaluate(`!document.querySelector('${details}') && document.activeElement.matches('${toggle}')`), 'Escape restores chat trigger')
  await key('b', 'KeyB', 66, 3)
  await until(hasDetails, 'open inspector')
  await key('Tab', 'Tab', 9)
  await key('End', 'End', 35)
  await until(() => evaluate("document.activeElement.matches('[role=tab][aria-selected=true]') && document.activeElement.textContent === 'Connectors'"), 'End selects last bot tab')
  await key('ArrowRight', 'ArrowRight', 39)
  await until(() => evaluate("document.activeElement.textContent === 'Profile' && document.activeElement.getAttribute('aria-selected') === 'true'"), 'arrow wraps bot tabs')
  assert.equal(await evaluate("document.querySelectorAll('[role=tab][tabindex=\"0\"]').length"), 1)

  await focus('button[aria-label="Settings"]')
  for (let i = 0; i < 40; i++) {
    await key('Tab', 'Tab', 9)
    if (await evaluate("document.activeElement.getAttribute('aria-label') === 'Summary & share'")) break
  }
  assert.equal(await evaluate("document.activeElement.getAttribute('aria-label')"), 'Summary & share')
  assert.equal(await hasDetails(), false, 'returning to chat reveals its focused controls')
  assert(await evaluate("(() => { const b=document.activeElement, r=b.getBoundingClientRect(); return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)) })()"))

  await key(',', 'Comma', 188, 2)
  await click('Appearance')
  await focus('[role="radiogroup"][aria-label="Theme"] [aria-checked="true"]')
  await key('End', 'End', 35)
  await key('ArrowRight', 'ArrowRight', 39)
  await until(() => evaluate("document.activeElement.textContent === 'System' && document.activeElement.getAttribute('aria-checked') === 'true'"), 'radio selection follows arrow focus')
  assert.equal(await evaluate("document.querySelectorAll('[aria-label=Theme] [role=radio][tabindex=\"0\"]').length"), 1)
  await click(originalTheme[0].toUpperCase() + originalTheme.slice(1))
  await clickSelector('button[aria-label="Close settings"]')
  win.setSize(1280, 820)
  await until(() => evaluate('innerWidth >= 1180'), 'return to docked width')
  if (originalDetails && !await hasDetails()) await clickSelector(toggle)
}

module.exports = { verifyKeyboardNavigation }
