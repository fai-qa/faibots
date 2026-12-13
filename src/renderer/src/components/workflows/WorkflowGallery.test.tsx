import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { seedMockData } from '../../lib/mock-seed'
import { WorkflowEditor } from './WorkflowEditor'
import { WorkflowGallery } from './WorkflowGallery'
import { workflowTemplate } from './templates'

it('previews the real delivery sequence and opens the missing app choice as its first step', () => {
  const gallery = renderToStaticMarkup(<WorkflowGallery open={vi.fn()}/>)
  const start = gallery.indexOf('aria-label="Use delivery template"')
  const card = gallery.slice(start, gallery.indexOf('</button>', start))
  expect(card.match(/data-preview-role="[^"]+"/g)).toEqual([
    'data-preview-role="input"', 'data-preview-role="task"', 'data-preview-role="review"', 'data-preview-role="app"'
  ])
  expect(card).toContain('Choose delivery action')
  const bots = seedMockData(1).bots
  const draft = workflowTemplate('delivery', bots[0]!.id)
  const editor = renderToStaticMarkup(<WorkflowEditor initial={draft} bots={bots} saved={vi.fn()} close={vi.fn()}/>)
  expect(editor).toContain('aria-label="Step settings"')
  expect(editor).toContain('value="Deliver the approved brief"')
  expect(editor).toContain('Manage apps')
})
