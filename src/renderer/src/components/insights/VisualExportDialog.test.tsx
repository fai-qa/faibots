import { act } from 'react'
import { expect, it, vi } from 'vitest'
import { installTestDom } from '../chat/test-dom'
import { comparisonExample } from './chart-editor'
import { VisualExportDialog } from './VisualExportDialog'

const download = vi.hoisted(() => vi.fn())
vi.mock('./visual-download', async importOriginal => ({
  ...await importOriginal<typeof import('./visual-download')>(), downloadVisual: download
}))

it('previews a copy, blocks incomplete edits, preserves drafts across layouts and retries failed exports', async () => {
  installTestDom()
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.createElement('div'))
  const source = { title: 'Dispatch Q2', chart: structuredClone(comparisonExample) }
  const find = (name: string) => [...document.body.querySelectorAll('button')].find(button =>
    button.textContent === name || button.getAttribute('aria-label') === name)!
  const click = async (name: string) => {
    const button = find(name)
    expect(button, name).toBeDefined()
    await act(async () => { button.dispatchEvent(new MouseEvent('click', { bubbles: true })) })
  }
  try {
    await act(async () => root.render(<VisualExportDialog source={source} onClose={() => {}} />))
    expect(download).not.toHaveBeenCalled()
    await click('Composition')
    expect(document.body.textContent).toContain('one complete series')
    expect(find('Export PNG').hasAttribute('disabled')).toBe(true)
    await click('Remove series 2')
    expect(find('Export PNG').hasAttribute('disabled')).toBe(false)
    await click('Process')
    await click('Add step')
    expect(document.body.textContent).toContain('Name every step')
    expect(find('Export PowerPoint').hasAttribute('disabled')).toBe(true)
    await click('Remove step 4')
    await click('Timeline')
    await click('Enlarge')
    await click('Back to editor')
    await click('Chart')
    expect(find('Composition').getAttribute('aria-pressed')).toBe('true')
    await click('Paste table')
    expect(find('Export Word').hasAttribute('disabled')).toBe(true)
    expect(find('Enlarge').hasAttribute('disabled')).toBe(true)
    expect(document.body.textContent).toContain('Replace chart data or cancel paste to export.')
    await click('Cancel paste')
    expect(find('Enlarge').hasAttribute('disabled')).toBe(false)
    download.mockRejectedValueOnce(new Error('Encoding failed')).mockResolvedValueOnce('Dispatch Q2.svg')
    await click('Export PNG')
    expect(document.body.textContent).toContain('Encoding failed')
    await click('Export SVG')
    expect(document.body.textContent).toContain('Download requested for Dispatch Q2.svg')
    expect(download).toHaveBeenCalledTimes(2)
    expect(download.mock.calls[1]![0].description).toContain('Planned 60')
    expect(download.mock.calls[1]![0].description).not.toContain('Delivered')
    expect(source.chart).toEqual(comparisonExample)
    await click('Line')
    expect(document.body.textContent).not.toContain('Download requested')
    download.mockRejectedValueOnce(new Error('Failed export'))
    await click('Export PNG')
    expect(document.body.textContent).toContain('Failed export')
    await click('Remove row 1')
    expect(document.body.textContent).not.toContain('Failed export')

    for (const success of [true, false]) {
      let finish!: () => void
      download.mockImplementationOnce(() => new Promise<string>((resolve, reject) => {
        finish = () => success ? resolve('old.png') : reject(new Error('Old failure'))
      }))
      await click('Export PNG')
      expect(document.body.textContent).toContain('Preparing file')
      await click('Add category')
      await click('Remove row 4')
      await act(async () => finish())
      expect(find('Export PNG').hasAttribute('disabled')).toBe(false)
      expect(document.body.textContent).not.toMatch(/old\.png|Old failure/)
    }
  } finally { await act(async () => root.unmount()) }
})
