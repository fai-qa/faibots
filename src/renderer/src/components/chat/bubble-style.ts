import clsx from 'clsx'

/** The same message surface is used in the workspace and the desktop companion. */
export function bubbleStyle(self: boolean, first = true, color?: string, pending = false) {
  return clsx('relative max-w-[min(100%,720px)] rounded-[18px] px-3.5 py-2', self
    ? clsx('rounded-br-[6px] text-on-ink', !first && 'rounded-tr-[6px]', color ? `${color} bg-bot text-white` : 'bg-ink', pending && 'opacity-70')
    : clsx('rounded-bl-[6px] bg-bubble-bot text-fg', !first && 'rounded-tl-[6px]'))
}
