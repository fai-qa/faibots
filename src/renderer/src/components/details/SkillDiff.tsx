import type { SkillEditFields } from '@shared/skill-review'

/** Full side-by-side text preserves context, including deletions and whitespace. */
export function SkillDiff({ original, modified }: { original: SkillEditFields | null; modified: SkillEditFields }) {
  return <section aria-label="Skill changes" className="space-y-2">
    <p className="text-[12px] text-fg-3">Review the original and modified instructions before applying. Bots assigned this skill will use the new instructions on their next turn.</p>
    <div className="grid grid-cols-2 gap-3">{[{ label: 'Original', fields: original }, { label: 'Modified', fields: modified }].map(({ label, fields }) => <div key={label} className="min-w-0 rounded-lg border border-line-soft p-3">
      <h4 className="mb-2 text-[12px] font-semibold">{label}</h4>
      {fields ? <><p className="break-words text-[12px] font-medium">{fields.name}</p><p className="mb-2 whitespace-pre-wrap break-words text-[12px] text-fg-3">{fields.description}</p><pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed">{fields.body}</pre></> : <p className="text-[12px] text-fg-3">New skill</p>}
    </div>)}</div>
  </section>
}
