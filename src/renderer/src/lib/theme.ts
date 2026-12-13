import { useLayoutEffect } from 'react'
import type { AppSettings } from '@shared/domain'

/** Apply the theme setting (system / light / dark) as the `dark` class on <html>. */
export function useTheme(theme: AppSettings['theme']): void {
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    media.addEventListener('change', apply)
    document.addEventListener('visibilitychange', apply)
    return () => {
      media.removeEventListener('change', apply)
      document.removeEventListener('visibilitychange', apply)
    }
  }, [theme])
}
