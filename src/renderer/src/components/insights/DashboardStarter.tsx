import type { StarterKind } from './chart-editor'

function Sample({ kind }: { kind: StarterKind }) {
  if (kind === 'number') return <svg viewBox="0 0 132 55" aria-hidden className="h-12 w-full">
    <text x="8" y="34" fill="var(--c-fg)" fontSize="26" fontWeight="650" letterSpacing="-1">98%</text>
    <path d="M77 37 L88 28 L97 31 L121 12" fill="none" stroke="var(--hue-cyan-fg)" strokeWidth="2.5" />
    <path d="M115 12 H121 V18" fill="none" stroke="var(--hue-cyan-fg)" strokeWidth="2.5" />
  </svg>
  if (kind === 'trend') return <svg viewBox="0 0 132 55" aria-hidden className="h-12 w-full">
    <path d="M3 46 L43 33 L85 19 L128 12 V52 H3 Z" fill="var(--hue-cyan-fg)" opacity=".12" />
    <path d="M3 46 L43 33 L85 19 L128 12" fill="none" stroke="var(--hue-cyan-fg)" strokeWidth="2.5" />
    <circle cx="128" cy="12" r="3" fill="var(--hue-cyan-fg)" />
  </svg>
  return <svg viewBox="0 0 132 55" aria-hidden className="h-12 w-full">
    {[[40,38],[48,46],[52,54],[60,58]].map(([target,actual],i) => <g key={i}>
      <rect x={4+i*32} y={52-target!*.7} width="10" height={target!*.7} rx="2" fill="var(--hue-blue-fg)" />
      <rect x={16+i*32} y={52-actual!*.7} width="10" height={actual!*.7} rx="2" fill="var(--hue-orange-fg)" />
    </g>)}
  </svg>
}

const templates = [
  { kind: 'comparison', title: 'Compare series' },
  { kind: 'trend', title: 'Track a trend' },
  { kind: 'number', title: 'Measure a target' }
] as const

export function DashboardStarter({ pick }: { pick: (kind: StarterKind) => void }) {
  return <section aria-label="Chart templates">
    <h2 className="text-[18px] font-semibold tracking-tight">Start with a chart</h2>
    <p className="mt-1 text-[12.5px] text-fg-2">Choose an example, then replace the sample figures with your own.</p>
    <div className="mt-3 grid grid-cols-1 gap-3 @sm:grid-cols-3">
      {templates.map(({ kind, title }) => <button type="button" key={kind} aria-label={title} onClick={() => pick(kind)}
        className="flex min-w-0 items-center gap-4 rounded-lg border border-line px-2 py-3 text-ui font-medium hover:border-focus hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent @sm:flex-col @sm:gap-2">
        <span className="block w-24 shrink-0 @sm:w-full"><Sample kind={kind} /></span>
        <span>{title}</span>
      </button>)}
    </div>
  </section>
}
