// The debugger can advertise the destination while the active document is
// still about:blank. Check the main world, including the page-specific preload.
function readiness(url, companion) {
  if (location.href !== url) return 'waiting for the installed document'
  if (document.readyState === 'loading') return 'document loading'
  if (companion) {
    if (window.faibots) throw Error('Unexpected main preload in the companion')
    if (typeof window.faiCompanion?.state !== 'function') return 'missing companion preload'
  } else if (typeof window.faibots?.invoke !== 'function') return 'missing main preload'
  return 'ready'
}

async function runInstalledCommand(ws, url, filename, mode, fn, args) {
  const label = mode + ' ' + filename
  let id = 0
  let stage = 'connecting'
  const deadline = Date.now() + 20_000
  async function exchange(expression, budget, checking = false) {
    let timer
    try {
      return await new Promise((resolve, reject) => {
        const fail = reason => reject(Error(label + ' (' + stage + '): ' + reason))
        timer = setTimeout(() => fail('timed out'), budget)
        ws.onclose = () => fail('renderer disconnected')
        ws.onerror = () => fail('renderer connection failed')
        if (!expression) {
          ws.onopen = resolve
          return
        }
        if (ws.readyState !== WebSocket.OPEN) return fail('renderer disconnected')
        const request = ++id
        ws.onmessage = event => {
          const reply = JSON.parse(event.data)
          if (reply.id !== request) return
          if (checking && /Cannot find context|Execution context was destroyed/i.test(reply.error?.message)) {
            return resolve('waiting for the new document context')
          }
          const error = reply.error?.message || reply.result?.exceptionDetails?.exception?.description
          if (reply.error || reply.result?.exceptionDetails) fail(error || 'evaluation failed')
          else resolve(reply.result.result.value)
        }
        ws.send(JSON.stringify({ id: request, method: 'Runtime.evaluate', params: {
          expression, awaitPromise: true, returnByValue: true
        } }))
      })
    } finally {
      clearTimeout(timer)
    }
  }

  try {
    await exchange(null, deadline - Date.now())
    const check = '(' + readiness.toString() + ')(' + JSON.stringify(url) + ',' + (filename === 'companion.html') + ')'
    stage = 'checking preload'
    for (;;) {
      const left = deadline - Date.now()
      if (left <= 0) throw Error(label + ' timed out: ' + stage)
      stage = await exchange(check, left, true)
      if (stage === 'ready') break
      await new Promise(resolve => setTimeout(resolve, 100))
    }
    // Guard against navigation between the read-only check and dispatch.
    // Never replay a command, even when the renderer loses the response.
    stage = 'running command'
    const command = '(' + fn.toString() + ')(...' + JSON.stringify(args) + ')'
    return await exchange(`(() => {
      if (${check} !== 'ready') throw Error('Installed document changed before dispatch')
      return ${command}
    })()`, 20_000)
  } finally {
    ws.close()
  }
}

module.exports = { runInstalledCommand }
