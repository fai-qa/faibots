const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')

async function until(check, label, timeout = 18_000) {
  const end = Date.now() + timeout
  while (Date.now() < end) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

function renderer(view) {
  const evaluate = async code => {
    try { return await view.executeJavaScript(code) }
    catch (error) { throw new Error('Renderer check failed: ' + code.slice(0, 160), { cause: error }) }
  }
  const invoke = (channel, params) => evaluate(`window.faibots.invoke(${JSON.stringify(channel)},${JSON.stringify(params)})`)
  const button = name => `[...document.querySelectorAll('button')].find(b=>!b.disabled&&b.getClientRects().length&&[b.getAttribute('aria-label'),b.getAttribute('title'),b.textContent.trim()].includes(${JSON.stringify(name)}))`
  const control = name => `[...document.querySelectorAll('input,textarea,select')].find(e=>e.getClientRects().length&&(e.getAttribute('aria-label')===${JSON.stringify(name)}||[...(e.closest('label')?.querySelectorAll('span')??[])].some(s=>s.textContent.trim()===${JSON.stringify(name)})))`
  const click = async name => {
    await until(() => evaluate(`Boolean(${button(name)})`), name)
    await evaluate(`${button(name)}.click()`)
  }
  const fill = async (name, value) => {
    const field = control(name)
    await until(() => evaluate(`Boolean(${field})`), name)
    await evaluate(`(() => { const field=${field}; field.focus(); field.select() })()`)
    await view.insertText(value)
  }
  const select = async (name, value) => {
    const field = control(name)
    await until(() => evaluate(`Boolean(${field})`), name)
    await evaluate(`(() => { const field=${field}; field.value=${JSON.stringify(value)}; field.dispatchEvent(new Event('change',{bubbles:true})) })()`)
    assert.equal(await evaluate(`${field}.value`), value, name)
  }
  const contains = (text) => until(() => evaluate(`document.body.innerText.includes(${JSON.stringify(text)})`), text)
  const route = async name => {
    await click(name)
    await until(() => evaluate(`[...document.querySelectorAll('h1,h2')].some(e=>e.textContent.trim()===${JSON.stringify(name)})`), name + ' heading')
  }
  return { evaluate, invoke, click, fill, select, contains, route }
}

module.exports = { renderer, until }
