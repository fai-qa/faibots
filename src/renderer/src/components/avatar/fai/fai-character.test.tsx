import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Bot } from '@shared/domain'
import { BotAvatar, GroupAvatar } from '../BotAvatar'
import { FaiAvatar } from './FaiAvatar'
import { mountFaiScene, phasePose } from './scene'
import { createRenderer } from './renderer'

const bot = { id: 'main', name: 'Renamed assistant', avatar: { shape: 'blob', color: 'blue' }, isPrimary: true } as Bot

afterEach(() => vi.unstubAllGlobals())

describe('fai identity in existing bot surfaces', () => {
  it('uses permanent primary identity, not a display-name match', () => {
    const main = renderToStaticMarkup(createElement(BotAvatar, { bot }))
    const other = renderToStaticMarkup(createElement(BotAvatar, { bot: { ...bot, name: 'fai', isPrimary: false } }))
    expect(main).toContain('class="fai-avatar"')
    expect(main).toContain('aria-label="Renamed assistant"')
    expect(other).toContain('fb-char')
    expect(other).not.toContain('class="fai-avatar"')
  })

  it('preserves an uploaded main-bot image and group members', () => {
    const custom = renderToStaticMarkup(createElement(BotAvatar, { bot: { ...bot, avatar: { ...bot.avatar, imageDataUrl: 'data:image/png;base64,AA==' } } }))
    expect(custom).toContain('<img')
    expect(custom).not.toContain('fai-avatar')
    const group = renderToStaticMarkup(createElement(GroupAvatar, { bots: [bot, { ...bot, id: 'peer', isPrimary: false }] }))
    expect(group).toContain('fai-avatar')
    expect(group).toContain('fb-char')
    expect(group).not.toContain('<canvas')
  })

  it('keeps small/history avatars vector-only, still and singly named', () => {
    const markup = renderToStaticMarkup(createElement(FaiAvatar, { size: 32, title: 'fai' }))
    expect(markup).not.toContain('<canvas')
    expect(markup).toContain('data-phase="static"')
    expect(markup).toContain('data-motion="paused"')
    expect(markup.match(/role="img"/g)).toHaveLength(1)
    expect(markup.match(/<ellipse /g)).toHaveLength(2)
    expect(markup).toContain('fill="none"')
    expect(renderToStaticMarkup(createElement(FaiAvatar, { size: 120, state: 'idle' }))).toContain('<canvas')
  })

  it('maps actual phases without manufacturing success or speech', () => {
    expect(['idle', 'reading', 'waiting'].map(p => phasePose(p as 'idle'))).toEqual(['listening', 'listening', 'listening'])
    expect(phasePose('thinking')).toBe('thinking')
    expect(phasePose('tool')).toBe('thinking')
    expect(phasePose('typing')).toBe('guiding')
    expect(phasePose()).toBe('listening')
  })
})

function harness(factoryError = false) {
  const frames = new Map<number, FrameRequestCallback>()
  let next = 0, time = 0
  const media = Object.assign(new EventTarget(), { matches: false })
  const forced = Object.assign(new EventTarget(), { matches: false })
  const doc = Object.assign(new EventTarget(), { hidden: false, defaultView: {
    matchMedia: (query: string) => query.includes('forced-colors') ? forced : media,
    requestAnimationFrame: (cb: FrameRequestCallback) => { frames.set(++next, cb); return next },
    cancelAnimationFrame: (id: number) => frames.delete(id)
  } })
  const canvas = Object.assign(new EventTarget(), { ownerDocument: doc }) as unknown as HTMLCanvasElement
  let intersect: (entries: { isIntersecting: boolean }[]) => void = () => undefined
  const disconnect = vi.fn()
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: typeof intersect) { intersect = cb }
    observe() {} disconnect = disconnect
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect = disconnect })
  const renderer = { draw: vi.fn(), dispose: vi.fn() }
  const factory = vi.fn(() => { if (factoryError) throw new Error('GPU unavailable'); return renderer })
  const available = vi.fn()
  const scene = mountFaiScene(canvas, { onRenderer: available }, factory)
  const step = () => {
    const pending = [...frames.values()]
    frames.clear()
    pending.forEach(cb => cb(time += 16))
  }
  return { frames, media, forced, doc, canvas, renderer, available, disconnect, scene, step,
    visible: (on: boolean) => intersect([{ isIntersecting: on }]) }
}

describe('3D avatar lifecycle', () => {
  it('keeps the fallback until the first successful draw, then hands off only once', () => {
    const h = harness()
    expect(h.available).toHaveBeenLastCalledWith(false)
    expect(h.available).not.toHaveBeenCalledWith(true)
    h.visible(true)
    expect(h.available).not.toHaveBeenCalledWith(true)
    h.renderer.draw.mockImplementation(() => expect(h.available).not.toHaveBeenCalledWith(true))
    h.step()
    expect(h.available).toHaveBeenLastCalledWith(true)
    h.renderer.draw.mockImplementation(() => undefined)
    h.scene.setPhase('thinking'); h.step(); h.step()
    expect(h.available.mock.calls.filter(([ready]) => ready)).toHaveLength(1)
    h.scene.destroy()
    expect(h.available).toHaveBeenLastCalledWith(false)
    const next = harness()
    expect(next.available).not.toHaveBeenCalledWith(true)
    next.visible(true); next.step()
    expect(next.available).toHaveBeenLastCalledWith(true)
    next.scene.destroy()
  })

  it('never hands off a failed first frame and restores fallback after a later draw failure', () => {
    const failed = harness()
    failed.renderer.draw.mockImplementation(() => { throw new Error('draw failed') })
    failed.visible(true); failed.step()
    expect(failed.available).not.toHaveBeenCalledWith(true)
    expect(failed.renderer.dispose).toHaveBeenCalledTimes(1)
    failed.scene.destroy()
    const h = harness()
    h.visible(true); h.step()
    expect(h.available).toHaveBeenLastCalledWith(true)
    h.renderer.draw.mockImplementation(() => { throw new Error('draw failed') })
    h.scene.setPhase('thinking'); h.step()
    expect(h.available).toHaveBeenLastCalledWith(false)
    expect(h.frames.size).toBe(0)
    h.scene.destroy()
  })

  it('draws static history once and only loops for visible actual activity', () => {
    const h = harness()
    expect(h.frames.size).toBe(0)
    h.visible(true); h.step()
    expect(h.renderer.draw).toHaveBeenLastCalledWith('listening', expect.any(Number), true, 'three-quarter')
    expect(h.frames.size).toBe(0)
    h.scene.setPhase('thinking'); h.step()
    expect(h.frames.size).toBe(1)
    h.visible(false)
    expect(h.frames.size).toBe(0)
    h.visible(true); h.step()
    expect(h.frames.size).toBe(1)
    h.doc.hidden = true; h.doc.dispatchEvent(new Event('visibilitychange'))
    expect(h.frames.size).toBe(0)
    h.scene.destroy()
  })

  it('stops animation for changed reduced-motion and forced-color preferences', () => {
    const h = harness()
    h.visible(true); h.scene.setPhase('typing'); h.step()
    h.media.matches = true; h.media.dispatchEvent(new Event('change')); h.step()
    expect(h.renderer.draw).toHaveBeenLastCalledWith('guiding', expect.any(Number), true, 'three-quarter')
    expect(h.frames.size).toBe(0)
    h.scene.setPhase('tool'); h.step()
    expect(h.frames.size).toBe(0)
    expect(h.renderer.draw).toHaveBeenLastCalledWith('thinking', expect.any(Number), true, 'three-quarter')
    h.media.matches = false; h.media.dispatchEvent(new Event('change')); h.step()
    expect(h.frames.size).toBe(1)
    h.forced.matches = true; h.forced.dispatchEvent(new Event('change'))
    expect(h.frames.size).toBe(0)
    h.scene.destroy()
  })

  it('falls back after unavailable or lost WebGL and destroys idempotently', () => {
    const failed = harness(true)
    expect(failed.available).toHaveBeenLastCalledWith(false)
    failed.scene.destroy()
    const h = harness()
    h.visible(true); h.scene.setPhase('idle'); h.step()
    h.canvas.dispatchEvent(new Event('webglcontextlost', { cancelable: true }))
    expect(h.available).toHaveBeenLastCalledWith(false)
    expect(h.renderer.dispose).toHaveBeenCalledTimes(1)
    expect(h.frames.size).toBe(0)
    h.scene.destroy(); h.scene.destroy()
    expect(h.disconnect).toHaveBeenCalledTimes(2)
    expect(h.renderer.dispose).toHaveBeenCalledTimes(1)
    h.media.dispatchEvent(new Event('change')); h.doc.dispatchEvent(new Event('visibilitychange'))
    expect(h.frames.size).toBe(0)
  })

  it('cleans up compiled resources if a later shader fails', () => {
    const gl = {
      createProgram: vi.fn(() => 'program'), createShader: vi.fn(() => 'shader'), shaderSource: vi.fn(), compileShader: vi.fn(),
      getShaderParameter: vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(false), attachShader: vi.fn(),
      deleteShader: vi.fn(), deleteProgram: vi.fn(), deleteBuffer: vi.fn()
    }
    expect(() => createRenderer({ getContext: () => gl } as unknown as HTMLCanvasElement)).toThrow('Shader compilation failed')
    expect(gl.deleteShader).toHaveBeenCalledTimes(2)
    expect(gl.deleteProgram).toHaveBeenCalledWith('program')
  })
})
