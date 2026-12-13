const assert = require('node:assert/strict')

async function verifySettingsPage({ click, route, evaluate, invoke, screenshot, until }) {
  const page = 'main section[aria-label="faibots settings"]'
  const atSection = (name) => until(() => evaluate(`document.querySelector('#settings-heading')?.textContent === ${JSON.stringify(name)}`), name)
  const atMarketplace = () => until(() => evaluate("document.querySelector('main h1')?.textContent === 'Marketplace'"), 'return to marketplace')
  const originalTheme = (await invoke('settings:get')).theme
  await route('Marketplace')
  await click('Settings')
  await until(() => evaluate(`Boolean(document.querySelector('${page}')) && !document.querySelector('[aria-modal="true"]')`), 'settings is the main page')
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
