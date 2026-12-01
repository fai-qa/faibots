import { act } from 'react'
import type { Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { installTestDom } from '../chat/test-dom'
import { useData } from '../../store/data'
import { AboutSection } from './GeneralSections'

const approvedCopy = 'Your chats and settings stay on this computer. Prompts go to the model providers you add, and connected tools receive what they need to run.'

describe('About section', () => {
  let root: Root | undefined
  let host: HTMLDivElement | undefined

  afterEach(async () => {
    if (root) await act(async () => root!.unmount())
    root = undefined
    host?.parentNode?.removeChild(host)
    host = undefined
    useData.setState({ appInfo: undefined })
  })

  it('says chats and settings stay local while prompts and connected tools leave this computer', async () => {
    installTestDom()
    useData.setState({
      appInfo: {
        name: 'faibots',
        version: '0.1.0-preview.9',
        platform: 'win32',
        dataDir: 'C:\\Users\\example\\AppData\\Roaming\\faibots'
      }
    })
    host = document.createElement('div')
    document.body.appendChild(host)
    const { createRoot } = await import('react-dom/client')
    root = createRoot(host)
    await act(async () => {
      root!.render(<AboutSection />)
    })
    expect(host.textContent).toContain('Version 0.1.0-preview.9')
    expect(host.textContent).toContain(approvedCopy)
    expect(host.textContent).not.toContain(['Everything', 'stays on this computer'].join(' '))
  })
})
