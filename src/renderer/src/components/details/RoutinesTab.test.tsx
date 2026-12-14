import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSettings, Bot, Routine, RoutineInput, RoutineSchedule } from '@shared/domain'
import { useData } from '../../store/data'
import { installTestDom } from '../chat/test-dom'

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), setup: vi.fn(), settings: vi.fn(), save: vi.fn() }))
vi.mock('../../lib/bridge', () => ({ invoke: mocks.invoke, errorMessage: (error: Error) => error.message }))
vi.mock('../../lib/providers', () => ({ modelSetupIssue: mocks.setup }))
vi.mock('../../store/actions', () => ({ attempt: vi.fn(), openBot: vi.fn(), run: vi.fn(), saveSettings: mocks.save }))
vi.mock('../../store/ui', () => ({ openSettings: mocks.settings, confirmDialog: vi.fn(), toast: vi.fn(), useUi: { setState: vi.fn() } }))
vi.mock('./ModelPicker', () => ({ ModelSetupPrompt: () => null }))
import { RoutinesTab } from './RoutinesTab'

const bot = { id: 'synthetic-bot', name: 'Synthetic bot', dailyRunLimit: 5 } as Bot
const allMonths = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
let root: Root
let host: HTMLDivElement
let routines: Routine[]

function routine(schedule: RoutineSchedule, overrides: Partial<Routine> = {}): Routine {
  return {
    id: 'synthetic-routine', botId: bot.id, name: 'Monthly review', prompt: 'Review the synthetic report.',
    schedule, enabled: false, webhookEnabled: false, hasWebhookToken: false, createdBy: 'user', createdAt: 1, updatedAt: 1,
    ...overrides
  }
}

beforeEach(async () => {
  const dom = installTestDom()
  // Enable React's normal input-event path in this deliberately small DOM shim.
  Object.defineProperty(dom, 'oninput', { value: null, configurable: true })
  const create = dom.createElement.bind(dom)
  vi.spyOn(dom, 'createElement').mockImplementation(tag => {
    const element = create(tag)
    if (tag === 'input') Object.defineProperty(element, 'type', { get: () => element.getAttribute('type') ?? 'text', set: value => element.setAttribute('type', value) })
    if (tag === 'select') Object.defineProperty(element, 'options', { get: () => element.querySelectorAll('option') })
    return element
  })
  mocks.invoke.mockReset()
  mocks.setup.mockReset()
  routines = []
  mocks.invoke.mockImplementation(async (channel: string, input: RoutineInput) => {
    if (channel === 'routines:list') return structuredClone(routines)
    if (channel === 'routines:runs') return []
    if (channel === 'routines:save') return routine(input.schedule, input)
    throw new Error(`Unexpected channel ${channel}`)
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  const { createRoot } = await import('react-dom/client')
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  useData.setState({ settings: null })
  host.parentNode?.removeChild(host)
  vi.restoreAllMocks()
})

function button(label: string): HTMLButtonElement {
  const found = [...document.body.querySelectorAll('button')].find(element => element.textContent === label || element.getAttribute('aria-label') === label)
  expect(found, `button ${label}`).toBeDefined()
  return found!
}
const click = (label: string) => act(async () => button(label).dispatchEvent(new MouseEvent('click', { bubbles: true })))
const field = (label: string) => document.body.querySelector(`[aria-label="${label}"]`) as HTMLInputElement | HTMLSelectElement
const selectedMonths = () => monthNames.flatMap((name, index) => button(name).getAttribute('aria-pressed') === 'true' ? [index + 1] : [])
const saves = () => mocks.invoke.mock.calls.filter(([channel]) => channel === 'routines:save').map(([, input]) => input as RoutineInput)
async function change(label: string, value: string) {
  const element = field(label)
  await act(async () => {
    element.value = value
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }))
  })
}
async function edit(value: Routine) {
  routines = [value]
  await act(async () => root.render(<RoutinesTab bot={bot} />))
  await click('Edit routine')
}

it('explains the scope of a workspace pause without resuming every bot from one profile', async () => {
  useData.setState({ settings: { background: { routinesPaused: true } } as AppSettings })
  await act(async () => root.render(<RoutinesTab bot={bot} />))
  expect(host.textContent).toContain('all bots')
  expect(host.textContent).toContain('routine webhooks')
  await click('Review background settings')
  expect(mocks.settings).toHaveBeenCalledWith('background')
  expect(mocks.save).not.toHaveBeenCalled()
})

describe('calendar routine editor', () => {
  it('permits a historical note edit and rejects moving the task to another past date', async () => {
    await edit(routine({ kind: 'once', at: new Date(2001, 0, 1, 9, 0, 5).getTime() }))
    expect(button('Save').hasAttribute('disabled')).toBe(false)
    await change('Routine date', '2001-01-02')
    expect(document.body.textContent).toContain('Choose a future date and time.')
    expect(button('Save').hasAttribute('disabled')).toBe(true)
    expect(saves()).toHaveLength(0)
  })

  it('round-trips an imported custom-month schedule without turning it on or starting a run', async () => {
    const imported = routine({ kind: 'monthly', time: '17:45', dayOfMonth: 31, months: [2, 5, 11] })
    await edit(imported)
    expect(button('By month').getAttribute('aria-checked')).toBe('true')
    expect(field('Time').value).toBe('17:45')
    expect(field('Day of month').value).toBe('31')
    expect(selectedMonths()).toEqual([2, 5, 11])
    expect(document.body.textContent).toContain('Days 29–31 run on the last day when the month is shorter.')
    expect(document.body.textContent).toContain('your local time')
    await click('Save')
    expect(saves()).toEqual([{
      id: imported.id, botId: bot.id, name: imported.name, prompt: imported.prompt,
      schedule: imported.schedule, enabled: false, webhookEnabled: false
    }])
    expect(mocks.invoke.mock.calls.every(([channel]) => ['routines:list', 'routines:runs', 'routines:save'].includes(channel))).toBe(true)
  })

  it.each([
    ['0', [1, 4, 7, 10]], ['1', [2, 5, 8, 11]], ['2', [3, 6, 9, 12]]
  ])('selects quarterly pattern %s and retains its day and time', async (pattern, months) => {
    await edit(routine({ kind: 'monthly', time: '10:20', dayOfMonth: 30, months: [2, 5, 11] }))
    await change('Quarterly pattern', String(pattern))
    expect(selectedMonths()).toEqual(months)
    await click('Save')
    expect(saves()[0]).toMatchObject({ schedule: { kind: 'monthly', time: '10:20', dayOfMonth: 30, months }, enabled: false })
  })

  it('can expand quarterly to monthly or choose a custom set, and refuses an empty set', async () => {
    await edit(routine({ kind: 'monthly', time: '08:15', dayOfMonth: 1, months: [1, 4, 7, 10] }))
    await click('Every month')
    expect(selectedMonths()).toEqual(allMonths)
    for (const name of monthNames) await click(name)
    expect(button('Save').hasAttribute('disabled')).toBe(true)
    expect(document.body.textContent).toContain('Choose at least one month.')
    await click('March')
    await click('December')
    await change('Day of month', '29')
    await change('Time', '19:05')
    expect(button('Save').hasAttribute('disabled')).toBe(false)
    await click('Save')
    expect(saves()[0]!.schedule).toEqual({ kind: 'monthly', time: '19:05', dayOfMonth: 29, months: [3, 12] })
  })

  it('starts a monthly conversion at day 1 and every month, preserving the daily time and enabled webhook', async () => {
    await edit(routine({ kind: 'daily', time: '09:30', days: [1, 3] }, { enabled: true, webhookEnabled: true, hasWebhookToken: true }))
    await click('By month')
    expect(selectedMonths()).toEqual(allMonths)
    expect(field('Day of month').value).toBe('1')
    expect(field('Time').value).toBe('09:30')
    await click('Save')
    expect(saves()[0]).toMatchObject({ schedule: { kind: 'monthly', time: '09:30', dayOfMonth: 1, months: allMonths }, enabled: true, webhookEnabled: true })
    expect(mocks.invoke.mock.calls.some(([channel]) => channel === 'routines:webhook-token')).toBe(false)
  })

  it('requires a whole day from 1 to 31 and a time before saving', async () => {
    await edit(routine({ kind: 'monthly', time: '08:00', dayOfMonth: 1, months: allMonths }))
    for (const value of ['', '0', '32', '1.5']) {
      await change('Day of month', value)
      expect(button('Save').hasAttribute('disabled')).toBe(true)
    }
    await change('Day of month', '31')
    await change('Time', '')
    expect(button('Save').hasAttribute('disabled')).toBe(true)
    await change('Time', '08:00')
    expect(button('Save').hasAttribute('disabled')).toBe(false)
    await click('Save')
    expect(saves()[0]!.schedule).toEqual({ kind: 'monthly', time: '08:00', dayOfMonth: 31, months: allMonths })
  })

  it('retains weekday morning defaults for new routines and offers every month on day 1', async () => {
    await act(async () => root.render(<RoutinesTab bot={bot} />))
    await click('New')
    expect(button('At a time').getAttribute('aria-checked')).toBe('true')
    expect(field('Time').value).toBe('08:00')
    for (const name of ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) expect(button(name).getAttribute('aria-pressed')).toBe('true')
    for (const name of ['Saturday', 'Sunday']) expect(button(name).getAttribute('aria-pressed')).toBe('false')
    await click('By month')
    expect(selectedMonths()).toEqual(allMonths)
    expect(field('Day of month').value).toBe('1')
    expect(field('Time').value).toBe('08:00')
    expect(saves()).toEqual([])
  })

  it('keeps a newly scheduled manual routine off until its model is ready', async () => {
    mocks.setup.mockReturnValue('missing-model')
    await edit(routine({ kind: 'manual' }, { enabled: true }))
    await click('By month')
    expect(document.body.textContent).toContain('This schedule will be saved off.')
    await click('Save')
    expect(saves()[0]).toMatchObject({ schedule: { kind: 'monthly', time: '08:00', dayOfMonth: 1, months: allMonths }, enabled: false })
  })

  it.each<RoutineSchedule>([
    { kind: 'daily', time: '06:45', days: [1, 3, 5] },
    { kind: 'interval', everyMinutes: 90 },
    { kind: 'manual' }
  ])('preserves existing $kind schedules when saved without edits', async schedule => {
    await edit(routine(schedule, { enabled: true }))
    await click('Save')
    expect(saves()[0]).toMatchObject({ schedule, enabled: true })
  })
})
