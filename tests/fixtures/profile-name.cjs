const assert = require('node:assert/strict')

// Exercise the actual switch, including releasing the mouse after blur saved a rename.
module.exports = async function profileName(window, invoke, waitForWindow, first, conversationId) {
  const view = window.webContents
  const run = source => view.executeJavaScript(source, true)
  const wait = (test, label) => waitForWindow(run, test, label)
  const field = 'document.querySelector(\'input[aria-label="Your name"]\')'
  const toggle = 'document.querySelector(\'button[aria-label="Share my name with models"]\')'
  const saved = (name, enabled) => wait(`window.faibots.invoke('settings:get').then(s =>
    s.userName === ${JSON.stringify(name)} && s.shareNameWithModels === ${enabled} &&
    ${toggle}?.getAttribute('aria-checked') === '${enabled}')`, 'saved name and sharing choice')
  const fill = async name => {
    await run(`${field}.focus(); ${field}.select()`)
    await view.insertText(name)
  }
  window.focus()
  view.focus()
  await run(`document.querySelector('aside button[aria-label="Settings"]').click()`)
  await wait(`Boolean(${field} && ${toggle})`, 'name controls')
  if (first) {
    assert.equal(await run(`${toggle}.disabled`), true)
    await fill('Sample Editor')
    await run(`${field}.blur()`)
    await saved('Sample Editor', false)
    await run(`${toggle}.click()`)
    await saved('Sample Editor', true)
  } else {
    await saved('Sample Editor', true)
    await fill('Changed Editor')
    const point = await run(`(() => {
      const rect = ${toggle}.getBoundingClientRect()
      return [rect.left + rect.width / 2, rect.top + rect.height / 2]
    })()`)
    const [x, y] = point.map(position => Math.round(position * view.getZoomFactor()))
    const mouse = type => view.sendInputEvent({ type, button: 'left', x, y, clickCount: 1 })
    mouse('mouseDown')
    await saved('Changed Editor', false)
    mouse('mouseUp')
    // A focus action queued in the renderer ensures the release has been handled.
    await run(`${field}.focus()`)
    assert.equal(await run(`${toggle}.getAttribute('aria-checked')`), 'false')
  }
  await run(`document.querySelector('button[aria-label="Close settings"]').click()`)
  await wait(`!!document.querySelector('main textarea[aria-label="Message fai"]')`, 'chat after settings')
  const request = first ? 'Use my saved name.' : 'Do another check.'
  const reply = first ? 'First check passed.' : 'Second check passed.'
  await invoke('conv:send', { conversationId, text: request, clientNonce: 'name-' + first,
    mentions: [], mentionsEveryone: false, attachmentPaths: [] })
  await wait(`window.faibots.invoke('conv:entries', { conversationId: ${JSON.stringify(conversationId)} })
    .then(r => r.entries.some(e => !e.isStreaming && e.text === ${JSON.stringify(reply)}))`, reply)
}
