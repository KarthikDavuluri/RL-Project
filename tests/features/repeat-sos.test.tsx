/** The form stays mounted between alerts, so each new SOS needs its own id or it is silently treated as the last one. */
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { SOSForm } from '@/components/emergency/SOSForm'

const ids: string[] = []
let fail = false
vi.mock('@/services/emergency', async (orig) => ({ ...(await orig<object>()), createSOS: vi.fn(async (x: { id: string }) => { ids.push(x.id); if (fail) throw new Error('storage full'); return { id: x.id } }) }))
vi.mock('@/app/AppProvider', () => ({ useApp: () => ({ user: { linkedId: 'c1', displayName: 'Asha', role: 'CITIZEN' }, comm: {}, snapshot: null, online: false }) }))
vi.mock('@/hooks/useGeolocation', () => ({ useGeolocation: () => ({ fix: { lat: 17.4, lng: 78.5, accuracy: 5, timestamp: 0 }, status: 'AVAILABLE', retry: () => {} }), lastKnownFix: () => null }))

const send = async () => {
  const b = [...document.querySelectorAll('button')].find((x) => x.textContent === 'Send SOS')!
  await act(async () => { b.click() })
}
const closeSuccessScreen = () => act(async () => { await new Promise((r) => setTimeout(r, 2800)) })

describe('sending SOS more than once', () => {
  it('gives each alert a new id, and keeps the id when retrying a failed one', async () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    const host = document.body.appendChild(document.createElement('div'))
    const root = createRoot(host)
    await act(async () => root.render(<MemoryRouter><SOSForm open onClose={() => {}} onCreated={() => {}} /></MemoryRouter>))
    fail = true; await send(); fail = false; await send()
    expect(ids[1]).toBe(ids[0])
    await closeSuccessScreen(); await send()
    expect(ids).toHaveLength(3); expect(ids[2]).not.toBe(ids[1])
    await act(async () => root.unmount()); host.remove()
  }, 15_000)
})
