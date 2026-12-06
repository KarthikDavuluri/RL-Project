import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'

/**
 * Same-device, same-origin transport over BroadcastChannel. It lets several RescueLink windows on ONE machine
 * (each its own node/profile, see ?node=) exchange real protocol frames for development and testing.
 * It is NOT a radio link and is never reported as Bluetooth or LoRa.
 */
export class LocalTabTransport extends BaseTransport {
  readonly id = 'local' as const
  private ch: BroadcastChannel | null = null
  private self = Math.random().toString(36).slice(2)
  async initialize() {
    if (typeof BroadcastChannel === 'undefined') this.setStatus({ state: 'UNSUPPORTED', detail: 'BroadcastChannel not available' })
    else this.setStatus({ state: 'DISCONNECTED', detail: 'Same-device tabs only (not a radio). Not enabled.' })
  }
  async connect() {
    if (typeof BroadcastChannel === 'undefined') return
    this.ch?.close()
    this.ch = new BroadcastChannel('rescuelink-local-v1')
    this.ch.onmessage = (e) => {
      const d = e.data as { from: string; data: Uint8Array }
      if (d?.from !== this.self && d.data instanceof Uint8Array) this.emit(d.data)
    }
    this.setStatus({ state: 'CONNECTED', detail: 'Same-device tabs only (not a radio link)', hardwareVerified: false })
  }
  async disconnect() { this.ch?.close(); this.ch = null; this.setStatus({ state: 'DISCONNECTED', detail: 'Same-device tabs disabled' }) }
  async send(frame: Uint8Array): Promise<SendResult> {
    if (!this.ch) return { ok: false, error: 'Local tab channel not open' }
    this.ch.postMessage({ from: this.self, data: frame })
    return { ok: true }
  }
  getCapabilities(): TransportCapabilities {
    return { id: 'local', label: 'Local tabs (dev)', mtu: 65535, broadcast: true, providesSignalInfo: false, physicalRadio: false, driverImplemented: true, requirements: ['Other RescueLink windows on this device (use ?node=name)'] }
  }
}
