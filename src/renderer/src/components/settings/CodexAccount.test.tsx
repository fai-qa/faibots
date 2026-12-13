import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CodexAccountDetails } from './CodexAccount'

describe('Codex account view', () => {
  it('displays reported plan, identity, account-wide remaining percentages and reset dates', () => {
    const markup = renderToStaticMarkup(createElement(CodexAccountDetails, { result: {
      ok: true, billing: 'subscription', message: 'Signed in.',
      codexAccount: { plan: 'prolite', email: 'fixture@example.test', checkedAt: 1700000000000, windows: [
        { bucket: 'Codex', bucketId: 'codex', usedPercent: 86, kind: 'secondary', minutes: 10080, resetsAt: 1700100000 }
      ] }
    } }))
    for (const label of ['Pro Lite', 'fixture@example.test', 'Weekly allowance', '14% remaining', 'Resets', 'Account-wide usage']) expect(markup).toContain(label)
  })

  it('keeps a verified account visible and explains a failed allowance read', () => {
    const markup = renderToStaticMarkup(createElement(CodexAccountDetails, { result: {
      ok: true, billing: 'subscription', message: 'Signed in.',
      codexAccount: { plan: 'pro', checkedAt: 1700000000000, allowanceUnavailable: true, windows: [] }
    } }))
    expect(markup).toContain('ChatGPT')
    expect(markup).toContain('Check account to try again')
    expect(markup).not.toContain('has not reported')
  })

  it('offers the bundled CLI sign-in command for a signed-out installation', () => {
    const markup = renderToStaticMarkup(createElement(CodexAccountDetails, { result: {
      ok: false, billing: 'unknown', message: 'Signed out.', codexLoginCommand: 'codex login'
    } }))
    expect(markup).toContain('Copy sign-in command')
    expect(markup).toContain('codex login')
    expect(markup).not.toContain('remaining')
  })
})
