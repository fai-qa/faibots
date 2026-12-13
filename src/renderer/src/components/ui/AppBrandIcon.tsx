import { Globe } from 'lucide-react'
import gmail from '../../assets/app-brands/gmail.svg'
import drive from '../../assets/app-brands/google-drive.svg'
import sheets from '../../assets/app-brands/google-sheets.svg'
import slides from '../../assets/app-brands/google-slides.svg'
import calendar from '../../assets/app-brands/google-calendar.svg'
import figma from '../../assets/app-brands/figma.png'
import notion from '../../assets/app-brands/notion.svg'
import slack from '../../assets/app-brands/slack.png'
import github from '../../assets/app-brands/github.png'
import linear from '../../assets/app-brands/linear.svg'
import microsoft from '../../assets/app-brands/microsoft-learn.svg'

const logos: Readonly<Record<string, string>> = {
  'gmail': gmail,
  'google-drive': drive,
  'google-sheets': sheets,
  'google-slides': slides,
  'google-calendar': calendar,
  'figma': figma,
  'notion': notion,
  'slack': slack,
  'github': github,
  'linear': linear,
  'microsoft-learn': microsoft
}

/** The adjacent app name labels each icon. Artwork is bundled for offline browsing. */
export function AppBrandIcon({ id, size = 24 }: { id: string; size?: number }) {
  const src = Object.hasOwn(logos, id) ? logos[id] : undefined
  return src
    ? <img src={src} alt="" aria-hidden="true" width={size} height={size}
        className={id === 'github' ? 'rounded bg-white p-0.5 object-contain' : 'object-contain'} />
    : <Globe size={size} aria-hidden="true" />
}
