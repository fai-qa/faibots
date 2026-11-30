import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SkillDiff } from './SkillDiff'

describe('skill review diff', () => {
  it('shows original and modified instructions, preserving deleted content for review', () => {
    const html = renderToStaticMarkup(<SkillDiff original={{ name: 'old-name', description: 'Old description', body: 'Keep this context\nDeleted instruction' }} modified={{ name: 'new-name', description: 'New description', body: 'Keep this context\nAdded instruction' }} />)
    for (const text of ['Original', 'Modified', 'old-name', 'new-name', 'Deleted instruction', 'Added instruction', 'next turn']) expect(html).toContain(text)
  })
})
