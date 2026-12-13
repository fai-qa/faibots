import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { OFFICIAL_RELEASE_PAGE, type UpdateCheck } from '@shared/app-update'
import { installTestDom } from '../chat/test-dom'
import { AppUpdate } from './AppUpdate'

const check = vi.hoisted(() => vi.fn())
vi.mock('../../lib/bridge', () => ({ invoke: check }))
let root: Root, host: HTMLElement
beforeEach(async () => {
  installTestDom()
  check.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
  await act(async () => root.render(<AppUpdate />))
})
afterEach(async () => { await act(async () => root.unmount()); host.parentNode?.removeChild(host) })
const press = () => act(async () => { host.querySelector('button')!.dispatchEvent(new MouseEvent('click', {bubbles:true})) })

it('waits for the user and prevents overlapping checks while keeping only the official release link', async () => {
  expect(check).not.toHaveBeenCalled()
  let finish!: (result: UpdateCheck) => void
  check.mockImplementationOnce(() => new Promise(resolve => { finish=resolve }))
  await press()
  await press()
  expect(check).toHaveBeenCalledExactlyOnceWith('app:check-update', undefined)
  expect(host.textContent).toContain('Checking GitHub')
  await act(async () => finish({status:'available',installedVersion:'1.2.0-beta.2',latestVersion:'1.2.0',installedPrerelease:true}))
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Version 1.2.0 is available. You’re using prerelease 1.2.0-beta.2.')
  expect(host.querySelector('a')?.getAttribute('href')).toBe(OFFICIAL_RELEASE_PAGE)
  expect(host.querySelector('a')?.getAttribute('target')).toBe('_blank')
  expect(host.querySelector('a')?.textContent.trim()).toBe('View update')
  check.mockImplementationOnce(() => new Promise(resolve => { finish=resolve }))
  await press()
  expect(host.querySelector('a')?.textContent.trim()).toBe('Official release page')
  expect(host.querySelector('a')?.getAttribute('href')).toBe(OFFICIAL_RELEASE_PAGE)
  await act(async () => finish({status:'unavailable', reason:'network'}))
  expect(host.querySelector('a')?.textContent.trim()).toBe('Official release page')
})

it('offers retry after offline or unavailable IPC and shows successful current and ahead outcomes', async () => {
  check.mockResolvedValueOnce({status:'unavailable',reason:'network'})
    .mockRejectedValueOnce(Error('IPC unavailable'))
    .mockResolvedValueOnce({status:'current',installedVersion:'1.2.0',latestVersion:'1.2.0',installedPrerelease:false})
    .mockResolvedValueOnce({status:'ahead',installedVersion:'1.3.0-rc.1',latestVersion:'1.2.0',installedPrerelease:true})
    .mockResolvedValueOnce({status:'unavailable',reason:'browser-preview'})
  for (const copy of ['Check your connection', 'could not complete', 'You’re up to date', 'prerelease build (1.3.0-rc.1) is ahead', 'Open the faibots desktop app']) {
    await press()
    expect(host.querySelector('[role="status"]')?.textContent).toContain(copy)
    expect(host.querySelector('button')?.textContent).toBe('Check for updates')
    expect(host.querySelector('a')?.textContent.trim()).toBe('Official release page')
  }
})
