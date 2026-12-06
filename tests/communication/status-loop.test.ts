import { describe, it, expect } from 'vitest'
import { BaseTransport, type SendResult, type TransportCapabilities } from '@/communication/TransportInterface'
import { CommunicationManager } from '@/communication/CommunicationManager'

/** Like the Wi-Fi and Bluetooth adapters: every send updates the status (traffic counters). */
class Counting extends BaseTransport {
  readonly id = 'wifi' as const
  sent = 0
  async initialize() { /* */ }
  async connect() { this.setStatus({ state: 'CONNECTED', detail: 'up', hardwareVerified: true }) }
  async disconnect() { /* */ }
  async send(f: Uint8Array): Promise<SendResult> { this.sent++; if (this.sent < 200) this.countTx(f.length); return { ok: true } }
  getCapabilities() { return { id: 'wifi', physicalRadio: true } as TransportCapabilities }
}
describe('status updates', () => {
  it('traffic counters never trigger a hello storm', async () => {
    const t = new Counting()
    const m = new CommunicationManager({ nodeId: 'n1', nodeType: 'CITIZEN', name: 'n', transports: [t], flushIntervalMs: 60_000, helloIntervalMs: 60_000 })
    await m.start(); await t.connect(); await new Promise((r) => setTimeout(r, 300))
    expect(t.sent).toBeLessThanOrEqual(2); m.stop()
  })
})
