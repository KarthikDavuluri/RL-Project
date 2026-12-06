import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import { AppProvider } from '@/app/AppProvider'
import { App } from '@/app/App'
import { RescueLinkDB, setDb } from '@/database/db'
import { useGeolocation } from '@/hooks/useGeolocation'
import { setupAdmin } from '@/services/auth'
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function mount(path: string) {
  const el = document.createElement('div'); document.body.appendChild(el); const root = createRoot(el)
  await act(async () => { root.render(<MemoryRouter initialEntries={[path]}><AppProvider><App /></AppProvider></MemoryRouter>) })
  for (let i = 0; i < 10; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  return { el, unmount: () => act(() => root.unmount()) }
}
describe('application runs without internet', () => {
  beforeEach(async () => { const db = new RescueLinkDB('ui-' + Math.random()); await db.open(); setDb(db); Object.defineProperty(navigator, 'onLine', { value: false, configurable: true }); vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('offline')) })
  afterEach(() => vi.restoreAllMocks())
  it('starts offline: landing page renders and shows login launch', async () => {
    const m = await mount('/'); expect(m.el.textContent).toContain('Rescue Still'); expect(m.el.textContent).toContain('Get Started'); await m.unmount()
  })
  it('reloads offline: state persists in IndexedDB and routes are protected', async () => {
    await setupAdmin('boss', 'Boss', 'Passw0rd!')
    const m = await mount('/command'); expect(m.el.textContent).toContain('Sign in'); await m.unmount()           // protected -> redirected to login
    const again = await mount('/login'); expect(again.el.textContent).toContain('Sign in'); expect(again.el.textContent).not.toContain('Set up command center'); await again.unmount() // admin survived "reload"
  })
  it('first run: picking the Command Center role shows administrator setup and the secret-code box', async () => {
    const m = await mount('/login'); const sel = m.el.querySelector('select')!; expect(Array.from(sel.options).map((o) => o.text)).toEqual(['Citizen', 'Rescue Team', 'Command Center']); expect(sel.value).toBe('CITIZEN') // default role
    expect(m.el.textContent).not.toContain('Secret code')
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(sel, 'COMMAND_CENTER'); sel.dispatchEvent(new Event('change', { bubbles: true })) })
    for (let i = 0; i < 5; i++) await act(async () => { await new Promise((r) => setTimeout(r, 20)) })
    expect(m.el.textContent).toContain('Set up command center'); expect(m.el.textContent).toContain('Secret code'); await m.unmount()
  })
  it('GPS coordinates are captured when device GPS is available', async () => {
    const watch = vi.fn((ok: PositionCallback) => { ok({ coords: { latitude: 17.385, longitude: 78.4867, accuracy: 12 } as GeolocationCoordinates, timestamp: 123 } as GeolocationPosition); return 1 })
    Object.defineProperty(navigator, 'geolocation', { value: { watchPosition: watch, clearWatch: vi.fn() }, configurable: true })
    let out: ReturnType<typeof useGeolocation> | undefined
    function Probe() { out = useGeolocation(); return null }
    const el = document.createElement('div'); const root = createRoot(el); await act(async () => root.render(<Probe />))
    expect(out!.status).toBe('AVAILABLE'); expect(out!.fix).toMatchObject({ lat: 17.385, lng: 78.4867, accuracy: 12 }); await act(async () => root.unmount())
  })
  it('GPS denied is reported honestly (manual location fallback)', async () => {
    Object.defineProperty(navigator, 'geolocation', { value: { watchPosition: (_: unknown, err: PositionErrorCallback) => { err({ code: 1, message: 'denied' } as GeolocationPositionError); return 1 }, clearWatch: vi.fn() }, configurable: true })
    let out: ReturnType<typeof useGeolocation> | undefined; function Probe() { out = useGeolocation(); return null }
    const el = document.createElement('div'); const root = createRoot(el); await act(async () => root.render(<Probe />)); expect(out!.status).toBe('DENIED'); expect(out!.fix).toBeNull(); await act(async () => root.unmount())
  })
})
