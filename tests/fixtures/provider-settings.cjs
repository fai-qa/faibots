const assert = require('node:assert/strict')

async function verifyBackgroundSettings({ click, fill, evaluate, invoke, until }) {
  await click('Background & routines')
  const preview = 'Reply previews on the desktop'
  const pause = 'Pause schedules and workflow webhooks'
  const toggle = label => `document.querySelector('button[role="switch"][aria-label="${label}"]')`
  const shown = (label, value) => until(() => evaluate(`${toggle(label)}?.getAttribute("aria-checked") === "${value}"`), label)
  const current = (await invoke('settings:get')).background
  assert.equal(current.routinesPaused, false)
  assert.equal(current.activityPreviews, true)
  const reset = async () => {
    await invoke('settings:update', { background: current })
    await shown(pause, false)
    await shown(preview, true)
  }

  // Queue another writer's update before the click, on the same renderer tick.
  // The switch cannot have seen the newer tray or privacy choice yet.
  const race = async (first, label) => {
    await evaluate(`(async () => {
      const write = window.faibots.invoke('settings:update', ${JSON.stringify({ background: { ...current, ...first } })})
      ${toggle(label)}.click()
      await write
    })()`)
    return (await invoke('settings:get')).background
  }
  await reset()
  const scope = await evaluate(`document.getElementById(${toggle(pause)}.getAttribute('aria-describedby'))?.textContent`)
  assert.match(scope, /including one-time runs/)
  assert.match(scope, /routine webhooks still work/)
  const afterPause = await race({ routinesPaused: true }, preview)
  await reset()
  const afterPrivacy = await race({ activityPreviews: false }, pause)
  const expected = { ...current, routinesPaused: true, activityPreviews: false }
  assert.deepEqual({ afterPause, afterPrivacy }, { afterPause: expected, afterPrivacy: expected })
  await shown(preview, false)
  await shown(pause, true)
  await reset()
  const original = (await invoke('settings:get')).webhooks
  assert.equal(original.enabled, false)
  await fill('Webhook port', '1024.5')
  await evaluate('document.activeElement.blur()')
  await until(() => evaluate(`Boolean(document.querySelector('#webhook-port-error')) && ${toggle('Accept webhook calls')}.disabled`), 'invalid port blocks activation')
  assert.deepEqual((await invoke('settings:get')).webhooks, original)
  await fill('Webhook port', String(original.port))
  await evaluate('document.activeElement.blur()')
  await until(() => evaluate(`!${toggle('Accept webhook calls')}.disabled`), 'valid port')
}

async function verifySettingsPage({ click, fill, route, evaluate, invoke, screenshot, until }) {
  const page = 'main section[aria-label="faibots settings"]'
  const atSection = (name) => until(() => evaluate(`document.querySelector('#settings-heading')?.textContent === ${JSON.stringify(name)}`), name)
  const atMarketplace = () => until(() => evaluate("document.querySelector('main h1')?.textContent === 'Marketplace'"), 'return to marketplace')
  const originalTheme = (await invoke('settings:get')).theme
  await route('Marketplace')
  await click('Settings')
  await until(() => evaluate(`Boolean(document.querySelector('${page}')) && !document.querySelector('[aria-modal="true"]')`), 'settings is the main page')
  if (process.platform === 'win32') await verifyBackgroundSettings({ click, fill, evaluate, invoke, until })
  assert(await evaluate("Boolean(document.querySelector('aside button[aria-label=\"Settings\"][aria-current=\"page\"]'))"))
  for (const theme of ['Light', 'Dark']) {
    await click('Appearance')
    await click(theme)
    await until(() => evaluate(`document.documentElement.classList.contains('dark') === ${theme === 'Dark'}`), theme + ' theme')
    await click('General')
    await atSection('General')
    await screenshot('settings-' + theme.toLowerCase(), 'Your name')
  }
  await click('Appearance')
  await click(originalTheme[0].toUpperCase() + originalTheme.slice(1))
  await click('Close settings')
  await atMarketplace()
  await click('Open Codex account settings')
  await atSection('Models & providers')
  await click('Close settings')
  await atMarketplace()
}

async function verifyProviderSettings({ click, fill, select, contains, evaluate, invoke, screenshot, until, provider }) {
  await invoke('providers:save', { kind: 'openai', label: 'Archive connection', defaultModelId: '', enabled: false })
  await click('Settings')
  await fill('Search settings', 'default model')
  await click('Models & providers')
  await contains('Configured providers')
  await contains('Disabled')
  await select('Default provider for new bots', provider.id)
  await fill('Default model ID for new bots', 'local-measure')
  await evaluate("document.activeElement.blur()")
  await until(async () => {
    const defaults = (await invoke('settings:get')).defaultModel
    return defaults?.providerId === provider.id && defaults.modelId === 'local-measure'
  }, 'the shared default route')
  await click('Check Workspace fixture')
  await contains('Connected.')
  await click('Models for Workspace fixture')
  await contains('local-measure')
  await click('Models for Workspace fixture')
  await fill('Search providers', 'gemini')
  await contains('No configured providers match your search.')
  await click('Set up Google Gemini')
  await contains('Add Google Gemini')
  await click('Cancel')
  await fill('Search providers', 'no-such-provider-type')
  await contains('No provider types match your search.')
  await fill('Search providers', '')
  await fill('Search settings', '')
  await screenshot('provider-settings', 'Connected.')
  await click('Edit Workspace fixture')
  await fill('Name', 'Dispatch lab')
  await click('Save')
  await until(() => evaluate(`document.querySelector('li[aria-label="Dispatch lab"]')?.innerText.includes('Not checked')`), 'provider edit invalidates old verification')
  assert.equal(await evaluate(`document.querySelector('li[aria-label="Dispatch lab"]').innerText.includes('Connected.')`), false)
  await click('Close settings')
  await until(() => evaluate("document.querySelector('main h1')?.textContent === 'Marketplace'"), 'return to marketplace')
  await click('New Bot')
  await fill('Name your Bot', 'Delivery coordinator')
  await click('Create bot')
  const bot = await until(async () => (await invoke('bots:list')).find((item) => item.name === 'Delivery coordinator'), 'new bot inherits the shared default')
  assert.deepEqual(bot.model, { providerId: provider.id, modelId: 'local-measure' })
}

module.exports = { verifySettingsPage, verifyProviderSettings }
