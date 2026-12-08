import { RescueLinkDB, setDb } from '@/database/db'
import { getRelayConfig, isLocalHost, parsePairing, setRelayToken, setStandbyRelay, takePairingFromUrl } from '@/communication/pairing'
import { WifiRelayTransport, type RelayEndpoint } from '@/communication/WifiRelayTransport'
import { isExternalUrl } from '@/app/networkGuard'

beforeEach(async () => { const db = new RescueLinkDB('pair-' + Math.random()); await db.open(); setDb(db) })

describe('pairing', () => {
  it('reads codes and links, and only trusts local relays', () => {
    expect(parsePairing(' ABCD2345EFGH ')).toEqual({ token: 'ABCD2345EFGH' })
    expect(parsePairing('192.168.1.4:8443/#pair=ABCD2345EFGH')).toEqual({ origin: 'https://192.168.1.4:8443', token: 'ABCD2345EFGH' })
    expect(parsePairing('https://relay.example.com/#pair=ABCD2345EFGH')).toBeNull()
    expect(parsePairing('hello')).toBeNull()
    expect(isLocalHost('laptop.local')).toBe(true); expect(isLocalHost('10.0.0.1')).toBe(true); expect(isLocalHost('1.2.3.4')).toBe(false)
  })
  it('takes the code from the QR link and removes it from the address bar', () => {
    const seen: string[] = []
    const hist = { state: null, replaceState: (_s: unknown, _t: string, u?: string | URL | null) => { seen.push(String(u)) } }
    expect(takePairingFromUrl({ hash: '#pair=ABCD2345EFGH', pathname: '/', search: '?p=a' }, hist)).toBe('ABCD2345EFGH')
    expect(seen).toEqual(['/?p=a'])
    expect(takePairingFromUrl({ hash: '#how', pathname: '/', search: '' }, hist)).toBeNull()
  })
  it('stores the code and the standby relay', async () => {
    await setRelayToken('ABCD2345EFGH')
    await setStandbyRelay('192.168.1.9:8443/#pair=ZZZZ2345EFGH')
    expect(await getRelayConfig()).toEqual({ token: 'ABCD2345EFGH', standby: { origin: 'https://192.168.1.9:8443', token: 'ZZZZ2345EFGH' } })
    expect(isExternalUrl('https://192.168.1.9:8443/relay/info')).toBe(false)
    await expect(setStandbyRelay('ABCD2345EFGH')).rejects.toThrow(/full pairing link/)
    await expect(setRelayToken('no')).rejects.toThrow()
  })
})

class FakeEventSource {
  static all: FakeEventSource[] = []
  onopen: (() => void) | null = null; onerror: (() => void) | null = null; closed = false
  private on = new Map<string, (e: MessageEvent) => void>()
  constructor(public url: string) { FakeEventSource.all.push(this) }
  addEventListener(type: string, cb: (e: MessageEvent) => void) { this.on.set(type, cb) }
  fire(type: string, data: string) { this.on.get(type)?.({ data } as MessageEvent) }
  close() { this.closed = true }
}
const endpoints: RelayEndpoint[] = [{ base: '', token: 'AAAA2345', name: 'primary' }, { base: 'https://192.168.1.9:8443', token: 'BBBB2345', name: 'standby' }]
const wait = (ms = 40) => new Promise((r) => setTimeout(r, ms))

describe('backup relay failover', () => {
  let up = { primary: true, standby: true }
  beforeEach(() => {
    up = { primary: true, standby: true }; FakeEventSource.all = []
    vi.stubGlobal('EventSource', FakeEventSource)
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const which = url.startsWith('https://') ? 'standby' : 'primary'
      if (!up[which]) throw new Error('down')
      return new Response(JSON.stringify(url.includes('/relay/send') ? { delivered: 1 } : { rescuelink: true, pairingRequired: true, paired: true }))
    }))
  })
  afterEach(() => vi.unstubAllGlobals())

  it('moves to the standby, asks for queued packets again, and returns to the primary', async () => {
    const t = new WifiRelayTransport({ endpoints: async () => endpoints, retryMs: 10, probeMs: 10 })
    const resync = vi.fn(); t.onResync(resync)
    await t.connect()
    expect(t.activeRelay()).toBe('primary')
    FakeEventSource.all[0].fire('peers', '1'); expect(resync).toHaveBeenCalledTimes(1)
    expect(t.getStatus().state).toBe('CONNECTED')

    up.primary = false; FakeEventSource.all[0].onerror!(); await wait()
    expect(t.activeRelay()).toBe('standby')
    const second = FakeEventSource.all.at(-1)!
    expect(second.url).toContain('https://192.168.1.9:8443/relay/events'); expect(second.url).toContain('token=BBBB2345')
    second.fire('peers', '2'); expect(resync).toHaveBeenCalledTimes(2)
    expect(await t.send(new Uint8Array([1, 2]))).toEqual({ ok: true })

    up.primary = true; await wait(60)
    expect(t.activeRelay()).toBe('primary'); expect(second.closed).toBe(true)
    await t.disconnect()
  })
  it('says pairing is needed instead of connecting with a wrong code', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ rescuelink: true, pairingRequired: true, paired: false }))))
    const t = new WifiRelayTransport({ endpoints: async () => [endpoints[0]], retryMs: 1000 })
    await t.connect()
    expect(t.getStatus().detail).toMatch(/Pairing needed/); expect(FakeEventSource.all).toHaveLength(0)
    expect(t.getCapabilities().label).toBe('LAN HTTPS Relay (Live)')
    await t.disconnect()
  })
})
