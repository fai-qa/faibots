import { memo, useEffect, useId, useRef, useState } from 'react'
import clsx from 'clsx'
import type { BotPhase } from '@shared/domain'
import { mountFaiScene, phasePose } from './scene'
import character from './character.json'
import './fai-avatar.css'

export interface FaiAvatarProps {
  size: number
  title?: string
  /** Omit for historical messages and other still illustrations. */
  state?: BotPhase
  className?: string
}


/** A small-vector identity and a larger, transparent 3D companion. */
export const FaiAvatar = memo(function FaiAvatar({ size, title, state, className }: FaiAvatarProps) {
  const host = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const scene = useRef<ReturnType<typeof mountFaiScene> | undefined>(undefined)
  const [rendered, setRendered] = useState(false)
  const gradient = useId().replace(/:/g, '')
  const large = size >= 64

  useEffect(() => {
    const element = host.current
    if (!element || state === undefined) return
    const doc = element.ownerDocument
    const win = doc.defaultView
    if (!win) return
    const motion = win.matchMedia('(prefers-reduced-motion: reduce)')
    let visible = false
    const sync = () => { element.dataset.motion = visible && !doc.hidden && !motion.matches ? 'running' : 'paused' }
    const observer = new IntersectionObserver(([entry]) => { visible = !!entry?.isIntersecting; sync() })
    observer.observe(element)
    motion.addEventListener('change', sync)
    doc.addEventListener('visibilitychange', sync)
    sync()
    return () => {
      observer.disconnect()
      motion.removeEventListener('change', sync)
      doc.removeEventListener('visibilitychange', sync)
      element.dataset.motion = 'paused'
    }
  }, [state !== undefined])

  useEffect(() => {
    if (!large || !canvas.current) return
    scene.current = mountFaiScene(canvas.current, { onRenderer: setRendered })
    return () => { scene.current?.destroy(); scene.current = undefined }
  }, [large])

  useEffect(() => { scene.current?.setPhase(state) }, [state, large])

  return (
    <span ref={host} className={clsx('fai-avatar', className)} style={{ width: size, height: size }}
      role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true}
      data-phase={state ?? 'static'} data-pose={phasePose(state)} data-motion="paused" data-renderer={rendered && large ? 'webgl' : 'svg'}>
      {large && <canvas ref={canvas} className="fai-avatar__canvas" aria-hidden="true" />}
      <svg className="fai-avatar__vector" viewBox="0 0 240 260" width={size} height={size} aria-hidden="true" focusable="false">
        <defs>
          <linearGradient id={`${gradient}-pearl`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ffffff" /><stop offset="0.48" stopColor="#e1ebf4" /><stop offset="1" stopColor="#97b3cd" />
          </linearGradient>
          <linearGradient id={`${gradient}-eye`} x1="0" y1="0" x2="0.4" y2="1">
            <stop offset="0" stopColor="#c3f4ff" /><stop offset="1" stopColor="#3298d3" />
          </linearGradient>
        </defs>
        <g className="fai-avatar__float">
          <g className="fai-avatar__frame" fill="none" strokeLinecap="round" strokeLinejoin="round">
            <path className="fai-avatar__edge" d={`${character.upper} ${character.lower}`} stroke="#587997" strokeWidth="20" />
            <path className="fai-avatar__pearl" d={`${character.upper} ${character.lower}`} stroke={`url(#${gradient}-pearl)`} strokeWidth="15" />
            <path className="fai-avatar__inset" d={`${character.upper} ${character.lower}`} stroke="#67b7ed" strokeWidth="3" />
          </g>
          <g className="fai-avatar__gaze">
            <g className="fai-avatar__eyes" fill={`url(#${gradient}-eye)`} stroke="#527a9b" strokeWidth="3">
              {character.eyes.map(eye => <ellipse key={eye.cx} {...eye} rx="11" ry="12" />)}
            </g>
          </g>
        </g>
      </svg>
    </span>
  )
})
