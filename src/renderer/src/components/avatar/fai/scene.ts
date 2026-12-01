import type { BotPhase } from '@shared/domain'
import { createRenderer } from './renderer'
import type { Pose } from './geometry.mjs'

const phasePoses: Record<BotPhase, Pose> = {
  idle: 'listening', reading: 'listening', thinking: 'thinking',
  tool: 'thinking', typing: 'guiding', waiting: 'listening'
}

export function phasePose(phase?: BotPhase): Pose {
  return phase === undefined ? 'listening' : phasePoses[phase]
}

type Renderer = ReturnType<typeof createRenderer>
interface SceneOptions { onRenderer: (available: boolean) => void }

/** Owns the sole RAF for a large avatar; model state is supplied by the host. */
export function mountFaiScene(canvas: HTMLCanvasElement, options: SceneOptions, factory = createRenderer) {
  const doc = canvas.ownerDocument
  const win = doc.defaultView!
  const motion = win.matchMedia('(prefers-reduced-motion: reduce)')
  const forced = win.matchMedia('(forced-colors: active)')
  let renderer: Renderer | undefined
  let phase: BotPhase | undefined
  let rendered = false
  let visible = false, destroyed = false, raf = 0, last = 0, time = 0
  // Keep the fallback until there are pixels, including when React remounts this scene.
  options.onRenderer(false)
  const ready = (next: boolean) => {
    if (rendered === next) return
    rendered = next
    options.onRenderer(next)
  }
  const still = () => phase === undefined || motion.matches
  const fail = () => {
    if (raf) win.cancelAnimationFrame(raf)
    raf = 0
    renderer?.dispose()
    renderer = undefined
    ready(false)
  }
  const frame = (now: number) => {
    raf = 0
    if (destroyed || !renderer || !visible || doc.hidden || forced.matches) return
    if (last) time += Math.min((now - last) / 1000, .05)
    last = now
    try { renderer.draw(phasePose(phase), time, still(), 'three-quarter') } catch { fail(); return }
    ready(true)
    if (!still()) raf = win.requestAnimationFrame(frame)
  }
  const redraw = () => {
    if (raf) win.cancelAnimationFrame(raf)
    raf = 0
    last = 0
    if (!destroyed && renderer && visible && !doc.hidden && !forced.matches) raf = win.requestAnimationFrame(frame)
  }
  try { renderer = factory(canvas) } catch { fail() }
  const intersection = new IntersectionObserver(([entry]) => { visible = !!entry?.isIntersecting; redraw() })
  const resize = new ResizeObserver(redraw)
  intersection.observe(canvas)
  resize.observe(canvas)
  const lost = (event: Event) => { event.preventDefault(); fail() }
  canvas.addEventListener('webglcontextlost', lost)
  doc.addEventListener('visibilitychange', redraw)
  motion.addEventListener('change', redraw)
  forced.addEventListener('change', redraw)
  return {
    setPhase(next?: BotPhase) { phase = next; redraw() },
    destroy() {
      if (destroyed) return
      destroyed = true
      if (raf) win.cancelAnimationFrame(raf)
      intersection.disconnect()
      resize.disconnect()
      canvas.removeEventListener('webglcontextlost', lost)
      doc.removeEventListener('visibilitychange', redraw)
      motion.removeEventListener('change', redraw)
      forced.removeEventListener('change', redraw)
      renderer?.dispose()
      renderer = undefined
      ready(false)
    }
  }
}
