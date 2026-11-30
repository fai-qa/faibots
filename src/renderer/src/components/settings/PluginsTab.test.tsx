import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { PluginPreview } from '@shared/plugins'
import { PluginPreviewCard, PluginsTab } from './PluginsTab'

describe('plugin settings', () => {
  it('shows local import and installed bundle regions', () => {
    const html = renderToStaticMarkup(<PluginsTab />)
    expect(html).toContain('Import JSON file')
    expect(html).toContain('Preview changes')
    expect(html).toContain('Installed plugin bundles')
    expect(html).toContain('Connectors need a separate activation')
  })
  it('renders resource changes, scopes, conflicts and explicit consent with apply disabled', () => {
    const preview: PluginPreview = { token: 'preview', id: 'review', name: 'Review', version: '2.0.0', previousVersion: '1.0.0', action: 'update',
      resources: [{ kind: 'skill', name: 'review', change: 'preserve', detail: 'Keep the edited instructions.' }], permissions: ['Run local command: node'], warnings: ['Saved disabled'], conflicts: ['Resource changed'] }
    const html = renderToStaticMarkup(<PluginPreviewCard preview={preview} busy={false} onApply={() => {}} onCancel={() => {}} />)
    expect(html).toContain('Keep the edited instructions.')
    expect(html).toContain('Run local command: node')
    expect(html).toContain('role="alert"')
    expect(html).toContain('I reviewed these changes')
    expect(html).toMatch(/disabled=""[^>]*>Update bundle/)
  })
})
