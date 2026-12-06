/**
 * Local Wi-Fi link: when the app is served by the RescueLink relay (server/lan.mjs), devices on the same network
 * exchange protocol frames through it. Same origin only, no internet. Frames are signed/encrypted by the layers above.
 */
import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'

const toB64 = (u: Uint8Array) => { let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s) }
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export class WifiRelayTransport extends BaseTransport {
  readonly id = 'wifi' as const
  private es: EventSource | null = null
  private self = Math.random().toString(36).slice(2, 14).padEnd(8, '0')
  private peers = 0
  async initialize() { if (this.status.state !== 'CONNECTED') this.setStatus({ state: 'DISCONNECTED', detail: 'No Wi-Fi relay found' }) }
  async connect() {
    if (this.es || typeof EventSource === 'undefined') return
    try { const info = await (await fetch('/relay/info', { cache: 'no-store' })).json(); if (!info?.rescuelink) return } catch { return } // not served by the relay
    this.es = new EventSource(`/relay/events?id=${this.self}`)
    this.es.addEventListener('peers', (e) => { this.peers = Number((e as MessageEvent).data) || 0; this.show() })
    this.es.addEventListener('frame', (e) => { try { this.emit(fromB64((e as MessageEvent).data)) } catch { /* corrupt frame: ignored */ } })
    this.es.onopen = () => this.show()
    this.es.onerror = () => { this.peers = 0; this.setStatus({ state: 'CONNECTING', detail: 'Wi-Fi relay lost, retrying…', hardwareVerified: false }) }
  }
  private show() {
    this.setStatus({ state: 'CONNECTED', detail: this.peers ? `${this.peers} other device(s) on the Wi-Fi relay` : 'Relay found, no other device yet', hardwareVerified: this.peers > 0 })
  }
  async disconnect() { this.es?.close(); this.es = null; this.peers = 0; this.setStatus({ state: 'DISCONNECTED', detail: 'Wi-Fi link off', hardwareVerified: false }) }
  async send(frame: Uint8Array): Promise<SendResult> {
    if (!this.es || this.status.state !== 'CONNECTED') return { ok: false, error: 'Wi-Fi relay not connected' }
    try {
      const r = await fetch(`/relay/send?id=${this.self}`, { method: 'POST', body: toB64(frame) })
      const { delivered } = await r.json() as { delivered?: number }
      if (!delivered) return { ok: false, error: 'No other device on the Wi-Fi relay', deferred: true }
      this.countTx(frame.length)
      return { ok: true }
    } catch (e) { return { ok: false, error: (e as Error).message } }
  }
  getCapabilities(): TransportCapabilities {
    return { id: 'wifi', label: 'Local Wi-Fi relay', mtu: 65535, broadcast: true, providesSignalInfo: false, physicalRadio: true, driverImplemented: true, requirements: ['Open the app from the relay address (npm run lan)', 'All devices on the same Wi-Fi or hotspot'] }
  }
}
