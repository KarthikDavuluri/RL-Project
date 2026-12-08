/**
 * Local Wi-Fi link: devices exchange protocol frames through the RescueLink relay (server/lan.mjs) on the same network.
 * No internet. Frames are signed and encrypted by the layers above; the relay additionally requires the pairing code.
 * A second (standby) relay can be configured: if the primary drops, the link moves there and moves back when it returns.
 */
import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'
import { getRelayConfig, onRelayConfigChange } from './pairing'
import type { Signal, SignalChannel } from './MeshLinkTransport'

const toB64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))
// Introductions for the direct device link share the relay, marked 'RS' so they are never read as protocol frames ('RL'/'RF').
const isSignal = (u: Uint8Array) => u[0] === 0x52 && u[1] === 0x53

/** `base` is '' for the relay that served this page, or the standby relay's origin. */
export interface RelayEndpoint { base: string; token: string; name: 'primary' | 'standby' }
export interface RelayOptions { endpoints?: () => Promise<RelayEndpoint[]>; retryMs?: number; probeMs?: number }

async function configuredEndpoints(): Promise<RelayEndpoint[]> {
  const { token, standby } = await getRelayConfig()
  return [{ base: '', token, name: 'primary' }, ...(standby ? [{ base: standby.origin, token: standby.token, name: 'standby' as const }] : [])]
}

type Probe = 'ok' | 'unpaired' | 'absent'

export class WifiRelayTransport extends BaseTransport implements SignalChannel {
  readonly id = 'wifi' as const
  private es: EventSource | null = null
  private self = Math.random().toString(36).slice(2, 14).padEnd(8, '0')
  private peers = 0
  private current: RelayEndpoint | null = null
  private wanted = false
  private attempting: Promise<void> | null = null
  private retry: ReturnType<typeof setTimeout> | null = null
  private probe: ReturnType<typeof setInterval> | null = null
  private powerSave = false
  private resync = new Set<() => void>()
  private signalled = new Set<(s: Signal) => void>()
  private needResync = false
  private offConfig: (() => void) | null = null

  constructor(private opts: RelayOptions = {}) { super() }

  async initialize() { if (this.status.state !== 'CONNECTED') this.setStatus({ state: 'DISCONNECTED', detail: 'No Wi-Fi relay found' }) }

  /** Called when the link has (re)joined a relay that has other devices: queued messages should be sent again now. */
  onResync(cb: () => void) { this.resync.add(cb); return () => { this.resync.delete(cb) } }
  /** Which relay is in use, for the UI. */
  activeRelay() { return this.current?.name ?? null }
  /** Blackout mode: look for a lost or returning relay less often. */
  setPowerSave(on: boolean) { this.powerSave = on; if (this.current?.name === 'standby') this.watchPrimary() }

  async connect() {
    this.wanted = true
    this.offConfig ??= onRelayConfigChange(() => { if (this.wanted) { this.drop(); void this.connect() } })
    if (this.es || typeof EventSource === 'undefined') return
    this.attempting ??= this.attempt().finally(() => { this.attempting = null })
    return this.attempting
  }

  private async check(e: RelayEndpoint): Promise<Probe> {
    try {
      const url = `${e.base}/relay/info${e.token ? `?token=${encodeURIComponent(e.token)}` : ''}`
      const signal = typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(4000) : undefined
      const info = await (await fetch(url, { cache: 'no-store', signal })).json() as { rescuelink?: boolean; paired?: boolean; pairingRequired?: boolean }
      if (!info?.rescuelink) return 'absent'
      return info.pairingRequired && !info.paired ? 'unpaired' : 'ok'
    } catch { return 'absent' }
  }

  private async attempt() {
    const list = await (this.opts.endpoints ?? configuredEndpoints)().catch(() => [] as RelayEndpoint[])
    let unpaired = false
    for (const e of list) {
      const r = await this.check(e)
      if (!this.wanted) return
      if (r === 'ok') return this.open(e)
      if (r === 'unpaired') unpaired = true
    }
    const configured = list.some((e) => e.token || e.base)
    this.current = null
    this.setStatus({ state: 'DISCONNECTED', hardwareVerified: false, detail: unpaired ? 'Pairing needed: scan the relay QR code or enter its code in Settings' : configured ? 'No relay reachable, retrying…' : 'No Wi-Fi relay found' })
    if (configured || unpaired) this.schedule() // not served by a relay and nothing configured: do not keep asking
  }

  private schedule() {
    if (this.retry || !this.wanted) return
    this.retry = setTimeout(() => { this.retry = null; void this.connect() }, (this.opts.retryMs ?? 4000) * (this.powerSave ? 4 : 1))
  }

  private open(e: RelayEndpoint) {
    this.current = e; this.needResync = true
    const es = new EventSource(`${e.base}/relay/events?id=${this.self}&token=${encodeURIComponent(e.token)}`)
    this.es = es
    es.addEventListener('peers', (ev) => {
      if (this.es !== es) return
      this.peers = Number((ev as MessageEvent).data) || 0; this.show()
      if (this.peers > 0 && this.needResync) { this.needResync = false; for (const cb of this.resync) cb() }
    })
    es.addEventListener('frame', (ev) => {
      try {
        const bytes = fromB64((ev as MessageEvent).data)
        if (!isSignal(bytes)) return this.emit(bytes)
        const s = JSON.parse(new TextDecoder().decode(bytes.subarray(2))) as Signal
        for (const cb of this.signalled) cb(s)
      } catch { /* corrupt frame: ignored */ }
    })
    es.onopen = () => { if (this.es === es) this.show() }
    es.onerror = () => {
      if (this.es !== es) return
      // do not wait on the browser's own retry: it only ever retries the same relay
      es.close(); this.es = null; this.peers = 0; this.current = null
      this.setStatus({ state: 'CONNECTING', detail: 'Wi-Fi relay lost, retrying…', hardwareVerified: false })
      this.schedule()
    }
    this.watchPrimary()
  }

  /** While on the standby, go back to the primary as soon as it answers. */
  private watchPrimary() {
    if (this.probe) clearInterval(this.probe); this.probe = null
    if (this.current?.name !== 'standby') return
    this.probe = setInterval(async () => {
      const primary = (await (this.opts.endpoints ?? configuredEndpoints)()).find((x) => x.name === 'primary')
      if (!primary || (await this.check(primary)) !== 'ok' || !this.wanted || this.current?.name !== 'standby') return
      this.drop(); this.open(primary)
    }, (this.opts.probeMs ?? 30_000) * (this.powerSave ? 3 : 1))
  }

  private show() {
    const via = this.current?.name === 'standby' ? 'standby relay' : 'Wi-Fi relay'
    this.setStatus({ state: 'CONNECTED', detail: this.peers ? `${this.peers} other device(s) on the ${via}` : `Joined the ${via}, no other device yet`, hardwareVerified: this.peers > 0 })
  }

  private drop() {
    this.es?.close(); this.es = null; this.peers = 0; this.current = null
    if (this.retry) clearTimeout(this.retry); this.retry = null
    if (this.probe) clearInterval(this.probe); this.probe = null
  }

  async disconnect() {
    this.wanted = false; this.offConfig?.(); this.offConfig = null; this.drop()
    this.setStatus({ state: 'DISCONNECTED', detail: 'Wi-Fi link off', hardwareVerified: false })
  }

  onSignal(cb: (s: Signal) => void) { this.signalled.add(cb); return () => { this.signalled.delete(cb) } }
  /** Pass an introduction to the other devices on the relay. Does nothing while no relay is joined. */
  async signal(s: Signal) {
    const e = this.current
    if (!this.es || !e) return
    const body = new TextEncoder().encode(JSON.stringify(s)), out = new Uint8Array(body.length + 2)
    out.set([0x52, 0x53]); out.set(body, 2)
    await fetch(`${e.base}/relay/send?id=${this.self}&token=${encodeURIComponent(e.token)}`, { method: 'POST', body: toB64(out) })
  }

  async send(frame: Uint8Array): Promise<SendResult> {
    const e = this.current
    if (!this.es || !e || this.status.state !== 'CONNECTED') return { ok: false, error: 'Wi-Fi relay not connected' }
    try {
      const r = await fetch(`${e.base}/relay/send?id=${this.self}&token=${encodeURIComponent(e.token)}`, { method: 'POST', body: toB64(frame) })
      if (r.status === 401) { this.drop(); this.setStatus({ state: 'DISCONNECTED', detail: 'Pairing needed: the relay code changed', hardwareVerified: false }); this.schedule(); return { ok: false, error: 'pairing required', deferred: true } }
      const { delivered } = await r.json() as { delivered?: number }
      if (!delivered) return { ok: false, error: 'No other device on the Wi-Fi relay', deferred: true }
      this.countTx(frame.length)
      return { ok: true }
    } catch (err) { return { ok: false, error: (err as Error).message } }
  }

  getCapabilities(): TransportCapabilities {
    return { id: 'wifi', label: 'LAN HTTPS Relay (Live)', mtu: 65535, broadcast: true, providesSignalInfo: false, physicalRadio: true, driverImplemented: true, requirements: ['Run the relay on a computer (npm run lan)', 'All devices on the same Wi-Fi or hotspot', 'Pair each device with the relay code'] }
  }
}
