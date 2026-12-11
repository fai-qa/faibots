const assert = require('node:assert/strict')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { setTimeout: delay } = require('node:timers/promises')
const { renderer, until } = require('./windows-renderer.cjs')

async function personalizeForCoding(win, botId, profile) {
  const view = win.webContents
  const { click, evaluate, invoke, contains } = renderer(view)
  const sidebarModule = 'aside [aria-label="Workspace"] button[aria-label="Analytics"]'
  const waitFor = (selector) => until(() => evaluate('Boolean(document.querySelector(' + JSON.stringify(selector) + '))'), selector)
  const choose = async (label, value) => {
    const selector = 'select[aria-label="' + label + '"]'
    await waitFor(selector)
    await evaluate(`(() => {const el=document.querySelector(${JSON.stringify(selector)});el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}))})()`)
  }
  const capture = async name => {
    await delay(350)
    writeFileSync(join(profile, name + '.png'), (await view.capturePage()).toPNG())
  }
  await click('All workspace modules')
  const press = keyCode => {
    view.sendInputEvent({ type: 'keyDown', keyCode })
    view.sendInputEvent({ type: 'keyUp', keyCode })
  }
  const pin = 'button[aria-label="Pin Analytics"]'
  await waitFor(pin)
  // Reach a toggle with Tab and activate it as a keyboard user.
  win.focus()
  view.focus()
  for (let i = 0; i < 23 && !await evaluate('document.activeElement.matches(' + JSON.stringify(pin) + ')'); i++) {
    press('Tab')
    await delay(20)
  }
  assert(await evaluate('document.activeElement.matches(' + JSON.stringify(pin) + ')'), 'keyboard reaches Analytics pin')
  press('Space')
  await until(async () => (await invoke('settings:get')).hiddenWorkspaceModules?.includes('analytics'), 'saved sidebar choice')
  assert(await evaluate('document.activeElement.matches(' + JSON.stringify(pin) + ')'), 'focus remains on the changed toggle')
  // Two input events can arrive before the first disk write completes.
  await evaluate(`(() => {
    document.querySelector('button[aria-label="Pin Threads"]').click()
    document.querySelector('button[aria-label="Pin Schedule"]').click()
  })()`)
  await until(async () => {
    const hidden = (await invoke('settings:get')).hiddenWorkspaceModules ?? []
    return ['analytics', 'tasks', 'schedules'].every(name => hidden.includes(name))
  }, 'rapid pin choices are all retained')
  await capture('workspace-module-pins')
  // The current page is still accessible from an unpinned module, including after reload.
  await click('Open Analytics')
  await contains('Analytics')
  assert.equal(await evaluate('Boolean(document.querySelector(' + JSON.stringify(sidebarModule) + '))'), false)
  const loaded = new Promise(done => view.once('did-finish-load', done))
  view.reload()
  await loaded
  await waitFor('button[aria-label="All workspace modules"]')
  assert.equal(await evaluate('Boolean(document.querySelector(' + JSON.stringify(sidebarModule) + '))'), false)
  // The command palette reaches an unpinned module without first restoring it.
  view.sendInputEvent({ type: 'keyDown', keyCode: 'K', modifiers: ['control'] })
  view.sendInputEvent({ type: 'keyUp', keyCode: 'K', modifiers: ['control'] })
  await waitFor('[role="dialog"][aria-label="Jump to"] input')
  await view.insertText('Analytics')
  press('Return')
  await until(() => evaluate("document.querySelector('main h1')?.textContent==='Analytics'"), 'keyboard opens hidden Analytics')
  await click('All workspace modules')
  await click('Restore default pins')
  await until(async () => (await invoke('settings:get')).hiddenWorkspaceModules?.length === 0, 'restored default modules')
  await click('Done')
  await waitFor(sidebarModule)
  await click('Settings')
  await click('Permissions')
  await choose('Workspace permission mode', 'review')
  await until(async () => (await invoke('settings:get')).permissionPreset === 'review', 'saved workspace mode')
  await capture('workspace-permission-mode')
  await click('Close settings')
  await click('Open fai')
  if (!await evaluate("Boolean(document.querySelector('aside[aria-label=Details]'))")) {
    const toggle = 'button[aria-label^="Toggle details"]'
    await waitFor(toggle)
    await evaluate('document.querySelector(' + JSON.stringify(toggle) + ').click()')
  }
  await click('Tools')
  await choose('Bot permission mode', 'explore')
  await until(async () => (await invoke('settings:get')).botPermissionPresets?.[botId] === 'explore', 'restrict bot mode')
  assert.equal((await invoke('tools:list', {botId})).find(tool => tool.name === 'write_file').effectivePermission, 'never')
  await capture('bot-explore-mode')
  await choose('Bot permission mode', '')
  await until(async () => !(await invoke('settings:get')).botPermissionPresets?.[botId], 'use workspace mode')
  const write = (await invoke('tools:list', {botId})).find(tool => tool.name === 'write_file')
  assert.equal(write.effectivePermission, 'ask')
  assert.equal(Boolean(write.autoAllowedInWorkspace), false)
  await click('Close details')
}

async function approvePreviewSteps(view, conversationId) {
  const { click, invoke } = renderer(view)
  for (const name of ['write_file', 'preview_html']) {
    const card = await until(async () => (await invoke('conv:entries', {conversationId})).entries
      .find(entry => entry.approval?.toolName === name && entry.approval.status === 'pending'), 'approval for ' + name)
    await click('Allow once')
    await until(async () => (await invoke('conv:entries', {conversationId})).entries
      .find(entry => entry.id === card.id)?.approval.status !== 'pending', 'resolved ' + name)
  }
}
module.exports = { personalizeForCoding, approvePreviewSteps }
