import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { Modal } from '@/components/ui'

describe('dialogs', () => {
  it('open on <body>, so a blurred header cannot trap them', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.body.appendChild(document.createElement('header'))
    const root = createRoot(host)
    await act(async () => root.render(<Modal open onClose={() => {}} title="QR relay">content</Modal>))
    const dialog = document.querySelector('[role="dialog"]')!
    expect(dialog.getAttribute('aria-label')).toBe('QR relay')
    expect(host.contains(dialog)).toBe(false)
    await act(async () => root.unmount())
    host.remove()
  })
})
