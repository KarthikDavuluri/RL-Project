import { BluetoothTransport, NUS_SERVICE } from '@/communication/BluetoothTransport'
import { LoRaTransport, BRIDGE_ID, LORA_MTU } from '@/communication/LoRaTransport'
import { encodeMessage } from '@/communication/MessageSerializer'
import type { WireMessage } from '@/communication/schema'

describe('Bluetooth adapter reports real status', () => {
  it('UNSUPPORTED when Web Bluetooth is absent (never pretends to be connected)', async () => {
    const t = new BluetoothTransport({ bluetooth: undefined }); await t.initialize()
    expect(t.getStatus()).toMatchObject({ state: 'UNSUPPORTED', hardwareVerified: false }); expect(await t.send(new Uint8Array([1]))).toMatchObject({ ok: false })
  })
  it('DISCONNECTED until a device is chosen; send fails while disconnected', async () => {
    const t = new BluetoothTransport({ bluetooth: { getAvailability: async () => true } as unknown as Bluetooth }); await t.initialize()
    expect(t.getStatus().state).toBe('DISCONNECTED'); expect((await t.send(new Uint8Array([1]))).ok).toBe(false)
  })
  it('cancelled chooser leaves it disconnected', async () => {
    const t = new BluetoothTransport({ bluetooth: { getAvailability: async () => true, requestDevice: async () => { throw Object.assign(new Error('cancel'), { name: 'NotFoundError' }) } } as unknown as Bluetooth }); await t.initialize()
    await expect(t.connect()).rejects.toThrow(); expect(t.getStatus()).toMatchObject({ state: 'DISCONNECTED', hardwareVerified: false })
  })
  it('connects over GATT, chunks writes to 20 bytes, receives notifications, detects drop', async () => {
    const writes: Uint8Array[] = []; let notify: ((e: Event) => void) | undefined; let drop: (() => void) | undefined
    const rx = { writeValueWithoutResponse: async (v: Uint8Array) => { writes.push(v) } }
    const tx = { startNotifications: async () => undefined, addEventListener: (_: string, f: (e: Event) => void) => { notify = f } }
    const dev = { name: 'RL-Bridge', id: 'dev1', gatt: { connected: true, connect: async () => ({ getPrimaryService: async (s: string) => { expect(s).toBe(NUS_SERVICE); return { getCharacteristic: async (c: string) => (c.includes('6e400002') ? rx : tx) } } }), disconnect: () => undefined }, addEventListener: (_: string, f: () => void) => { drop = f }, removeEventListener: () => undefined }
    const t = new BluetoothTransport({ bluetooth: { getAvailability: async () => true, requestDevice: async () => dev } as unknown as Bluetooth }); await t.initialize(); await t.connect()
    expect(t.getStatus()).toMatchObject({ state: 'CONNECTED', hardwareVerified: true, deviceName: 'RL-Bridge' })
    const frame = new Uint8Array(45).fill(7); expect((await t.send(frame)).ok).toBe(true); expect(writes.map((w) => w.length)).toEqual([20, 20, 5])
    const msg: WireMessage = { v: 1, messageId: 'm-12345678', emergencyId: 'E', sourceNodeId: 'a', destinationNodeId: 'b', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 0, longitude: 0, severity: 'LOW', payload: {}, ttl: 5, hopCount: 0, acknowledged: false, route: ['a'], mac: 'UNSIGNED' }
    const got: Uint8Array[] = []; t.receive((d) => got.push(d)); const f = encodeMessage(msg)
    for (let i = 0; i < f.length; i += 20) notify!({ target: { value: new DataView(f.slice(i, i + 20).buffer) } } as unknown as Event)
    expect(got).toHaveLength(1); expect(got[0]).toEqual(f)
    drop!(); expect(t.getStatus().state).toBe('CONNECTING'); await t.disconnect()
  })
})

/** Scriptable fake Web Serial port speaking the documented bridge protocol. */
function fakeSerial(opts: { identity?: string; txFail?: boolean }) {
  const enc = new TextEncoder(), dec = new TextDecoder(); const written: string[] = []; let push: (s: string) => void = () => undefined
  const readable = new ReadableStream<Uint8Array>({ start(c) { push = (s) => c.enqueue(enc.encode(s + '\n')) } })
  const writable = new WritableStream<Uint8Array>({ write(chunk) { const line = dec.decode(chunk).trim(); written.push(line)
    queueMicrotask(() => { if (line === 'AT+INFO') { if (opts.identity !== '') push(`+INFO:${opts.identity ?? BRIDGE_ID},1.0,1`) } else if (line.startsWith('AT+CFG')) push('+OK'); else if (line.startsWith('AT+TX')) push(opts.txFail ? '+ERR:BUSY' : '+TXDONE') }) } })
  const port = { open: async () => undefined, close: async () => undefined, readable, writable }
  return { serial: { requestPort: async () => port } as unknown as Serial, written, rx: (l: string) => push(l) }
}
describe('LoRa adapter reports real hardware availability', () => {
  it('UNSUPPORTED without Web Serial; no pretend radio', async () => {
    const t = new LoRaTransport({ serial: undefined }); const saved = (globalThis.navigator as unknown as { serial?: unknown }).serial; await t.initialize()
    expect(t.getStatus()).toMatchObject({ state: 'UNSUPPORTED', hardwareVerified: false }); expect((await t.send(new Uint8Array([1]))).ok).toBe(false); void saved
  })
  it('a serial port that is not a RescueLink bridge is rejected (hardware NOT verified)', async () => {
    const f = fakeSerial({ identity: 'SomeOtherDevice' }); const t = new LoRaTransport({ serial: f.serial, timeoutMs: 200 }); await t.initialize()
    await expect(t.connect()).rejects.toThrow(/not a RescueLink/); expect(t.getStatus()).toMatchObject({ state: 'ERROR', hardwareVerified: false })
  })
  it('a silent port times out and is reported as no hardware', async () => {
    const f = fakeSerial({ identity: '' }); const t = new LoRaTransport({ serial: f.serial, timeoutMs: 100 }); await t.initialize()
    await expect(t.connect()).rejects.toThrow(/Timeout/); expect(t.getStatus().hardwareVerified).toBe(false)
  })
  it('verified bridge: configures radio, fragments to MTU, hex-encodes TX, receives RX with RSSI/SNR', async () => {
    const f = fakeSerial({}); const t = new LoRaTransport({ serial: f.serial, timeoutMs: 500 }); await t.initialize(); await t.connect()
    expect(t.getStatus()).toMatchObject({ state: 'CONNECTED', hardwareVerified: true }); expect(f.written.some((w) => w.startsWith('AT+CFG=868000000,9,125000,5,14,18'))).toBe(true)
    const big = encodeMessage({ v: 1, messageId: 'm-12345678', emergencyId: 'E', sourceNodeId: 'a', destinationNodeId: 'b', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 0, longitude: 0, severity: 'LOW', payload: { t: 'x'.repeat(500) }, ttl: 5, hopCount: 0, acknowledged: false, route: ['a'], mac: 'UNSIGNED' })
    expect((await t.send(big)).ok).toBe(true); const tx = f.written.filter((w) => w.startsWith('AT+TX=')); expect(tx.length).toBeGreaterThan(1); tx.forEach((l) => expect((l.length - 6) / 2).toBeLessThanOrEqual(LORA_MTU))
    const got: Uint8Array[] = []; t.receive((d) => got.push(d)); for (const l of tx) f.rx(`+RX:-91,7.5,${l.slice(6)}`)
    await new Promise((r) => setTimeout(r, 20)); expect(got).toHaveLength(1); expect(got[0]).toEqual(big); expect(t.getStatus()).toMatchObject({ rssi: -91, snr: 7.5 }); await t.disconnect()
  })
  it('transmission failure is reported (ok:false) so the message stays queued', async () => {
    const f = fakeSerial({ txFail: true }); const t = new LoRaTransport({ serial: f.serial, timeoutMs: 500 }); await t.initialize(); await t.connect()
    expect(await t.send(new Uint8Array([0x52, 0x4c]))).toMatchObject({ ok: false, error: expect.stringContaining('BUSY') }); await t.disconnect()
  })
})
