const assert = require('node:assert/strict')
const { setTimeout: delay } = require('node:timers/promises')

async function until(check, label, timeout = 18_000) {
  const end = performance.now() + timeout
  while (performance.now() < end) {
    const value = await check()
    if (value) return value
    await delay(100)
  }
  throw new Error('Timed out waiting for ' + label)
}

async function captureRendered(view, label) {
  // Wait for the requested page's fonts and a paint, including when React
  // committed a new route just before the screenshot.
  let timer
  try {
    await Promise.race([
      view.executeJavaScript('document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))'),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('No paint for ' + label)), 10_000) })
    ])
    const image = await view.capturePage()
    assert(!image.isEmpty(), 'Empty screenshot for ' + label)
    return image.toPNG()
  } finally { clearTimeout(timer) }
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
    await until(() => evaluate(`(() => { const target=${button(name)}; if (!target) return false; target.click(); return true })()`), name)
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

module.exports = { renderer, until, captureRendered }
