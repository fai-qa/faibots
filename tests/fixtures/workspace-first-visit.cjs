const assert = require('node:assert/strict')

async function checkWelcome({ click, contains, evaluate, screenshot, until }) {
  const chat = 'document.querySelector(\'section[aria-label="fai"]\')'
  await until(() => evaluate(`Boolean(${chat}?.querySelector('[data-transcript] .fai-avatar'))`), 'welcome loaded')
  assert.equal(await evaluate(`[...${chat}.querySelectorAll('button')].filter(b => b.textContent.trim() === 'Set up a model').length`), 1)
  assert.doesNotMatch(await evaluate(`${chat}.innerText`), /Choose model|Open provider settings/)
  assert.equal(await evaluate(`Boolean(document.querySelector('aside[aria-label="Details"]'))`), false)
  await screenshot('model-welcome', 'Set up a model')
  await click('Set up a model')
  await until(() => evaluate("document.querySelector('#settings-heading')?.textContent === 'Models & providers'"), 'model settings')
  await click('Close settings')
  await contains('Set up a model')
  assert(await evaluate(`${chat}?.querySelector('button[aria-label^="Toggle details"]') != null`))
}

async function checkWorkspaceLinks({ click, contains, route, evaluate, screenshot, until }) {
  await route('Help')
  const help = 'document.querySelector(\'section[aria-label="Help"]\')'
  assert.equal(await evaluate(`${help}.querySelectorAll('li button').length`), 6)
  assert.equal(await evaluate(`${help}.querySelectorAll('li button svg').length`), 0)
  assert.deepEqual(await evaluate(`[...${help}.querySelectorAll('a[target="_blank"] svg')].map(icon => icon.closest('a').href)`), [
    'https://github.com/fai-qa/faibots/releases/latest', 'https://github.com/fai-qa/faibots/issues'
  ])
  await screenshot('workspace-help', 'Build a dashboard')
  await click('Build a dashboard')
  await contains('Start with a chart')
  const starter = 'document.querySelector(\'section[aria-label="Chart templates"]\')'
  assert.deepEqual(await evaluate(`[...${starter}.querySelectorAll('button')].map(button => button.querySelectorAll('svg').length)`), [1, 1, 1])
  await screenshot('chart-templates', 'Compare series')
  for (const [label, title] of [
    ['Compare series', 'Northstar weekly deliveries'],
    ['Track a trend', 'Weekly deliveries'],
    ['Measure a target', 'Delivery target attainment']
  ]) {
    await click(label)
    await contains('fictional example data')
    assert(await evaluate(`[...document.querySelectorAll('[role="dialog"] input')].some(field => field.value === ${JSON.stringify(title)})`), label)
    await click('Cancel')
    await until(() => evaluate(`!document.querySelector('[role="dialog"]')`), 'close example without saving')
  }
}

module.exports = { checkWelcome, checkWorkspaceLinks }
