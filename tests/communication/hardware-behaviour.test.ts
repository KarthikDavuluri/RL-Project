import { vi } from 'vitest'
import { BluetoothTransport } from '@/communication/BluetoothTransport'
import { LoRaTransport, BRIDGE_ID, DEFAULT_LORA_CONFIG } from '@/communication/LoRaTransport'
import { loraAirtimeMs, validateRadio, REGIONS, DutyCycleLimiter } from '@/communication/LoRaRegions'
import { encodeMessage, FrameStreamParser, fragment, Reassembler } from '@/communication/MessageSerializer'
import { makeNode } from '../helpers'
import { getDb } from '@/database/db'
import { COMMAND_CENTER_ID, type WireMessage } from '@/communication/schema'

const msg = (payload: Record<string, unknown> = {}): WireMessage => ({ v: 1, messageId: 'm-12345678', emergencyId: 'E', sourceNodeId: 'a', destinationNodeId: 'b', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 0, longitude: 0, severity: 'LOW', payload, ttl: 5, hopCount: 0, acknowledged: false, route: ['a'], mac: 'UNSIGNED' })

function bleDevice(over: { failServices?: boolean; connectFails?: number } = {}) {
  const writes: Uint8Array[] = []; const l: Record<string, (e: Event) => void> = {}; let drop: (() => void) | undefined; let connects = 0, fails = over.connectFails ?? 0
  const rx = { writeValueWithoutResponse: async (v: Uint8Array) => { writes.push(v) } }, tx = { startNotifications: async () => undefined, addEventListener: (n: string, f: (e: Event) => void) => { l[n] = f } }
  const dev = { name: 'RL-Bridge', id: 'd1', gatt: { connected: true, connect: async () => { connects++; if (fails-- > 0) throw new Error('GATT unreachable'); return { getPrimaryService: async () => { if (over.failServices) throw Object.assign(new Error('no such service'), { name: 'NotFoundError' }); return { getCharacteristic: async (c: string) => (c.includes('6e400002') ? rx : tx) } } } }, disconnect() {} }, addEventListener: (_: string, f: () => void) => { drop = f }, removeEventListener() {} }
  const bt = (request: () => Promise<unknown>) => ({ getAvailability: async () => true, requestDevice: request }) as unknown as Bluetooth
  return { dev, writes, notify: (u: Uint8Array) => l.characteristicvaluechanged({ target: { value: new DataView(u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength)) } } as unknown as Event), drop: () => drop!(), connects: () => connects, bt }
}

describe('Bluetooth transport — realistic behaviour', () => {
  afterEach(() => vi.useRealTimers())
  it('permission denied in the chooser is an ERROR, never "connected"', async () => {
    const d = bleDevice(); const t = new BluetoothTransport({ bluetooth: d.bt(async () => { throw Object.assign(new Error('blocked'), { name: 'SecurityError' }) }) }); await t.initialize()
    await expect(t.connect()).rejects.toThrow(); expect(t.getStatus()).toMatchObject({ state: 'ERROR', hardwareVerified: false })
  })
  it('a device without the UART service is rejected (not a RescueLink bridge)', async () => {
    const d = bleDevice({ failServices: true }); const t = new BluetoothTransport({ bluetooth: d.bt(async () => d.dev) }); await t.initialize()
    await expect(t.connect()).rejects.toThrow(); expect(t.getStatus()).toMatchObject({ state: 'ERROR', hardwareVerified: false })
  })
  it('adapter powered off is reported', async () => {
    const t = new BluetoothTransport({ bluetooth: { getAvailability: async () => false } as unknown as Bluetooth }); await t.initialize(); expect(t.getStatus().state).toBe('ERROR')
  })
  it('large (4 KB) messages are chunked to 20 B and reassembled byte-exact on the way back', async () => {
    const d = bleDevice(); const t = new BluetoothTransport({ bluetooth: d.bt(async () => d.dev) }); await t.initialize(); await t.connect()
    const f = encodeMessage(msg({ blob: 'z'.repeat(4000) })); expect((await t.send(f)).ok).toBe(true); expect(d.writes.every((w) => w.length <= 20)).toBe(true); expect(d.writes.reduce((n, w) => n + w.length, 0)).toBe(f.length)
    const got: Uint8Array[] = []; t.receive((x) => got.push(x)); for (let i = 0; i < f.length; i += 17) d.notify(f.slice(i, i + 17)); expect(got).toHaveLength(1); expect(got[0]).toEqual(f)
  })
  it('garbage notifications between frames do not break framing', () => {
    const f = encodeMessage(msg()); const p = new FrameStreamParser(); expect(p.feed(new Uint8Array([1, 2, 3, 0x52]))).toHaveLength(0); expect(p.feed(f)).toHaveLength(1)
  })
  it('reconnects with exponential back-off after a link drop, then gives up and reports it', async () => {
    vi.useFakeTimers(); const d = bleDevice(); const t = new BluetoothTransport({ bluetooth: d.bt(async () => d.dev) }); await t.initialize(); await t.connect(); expect(d.connects()).toBe(1)
    d.drop(); expect(t.getStatus().state).toBe('CONNECTING'); await vi.advanceTimersByTimeAsync(1100); expect(t.getStatus().state).toBe('CONNECTED'); expect(d.connects()).toBe(2)
    const d2 = bleDevice({ connectFails: 99 }); const t2 = new BluetoothTransport({ bluetooth: d2.bt(async () => d2.dev) }); await t2.initialize()
    d2.dev.gatt.connect = (async () => ({ getPrimaryService: async () => ({ getCharacteristic: async (c: string) => (c.includes('6e400002') ? { writeValueWithoutResponse: async () => undefined } : { startNotifications: async () => undefined, addEventListener() {} }) }) })) as never
    await t2.connect(); d2.dev.gatt.connect = (async () => { throw new Error('gone') }) as never; d2.drop(); await vi.advanceTimersByTimeAsync(200_000)
    expect(t2.getStatus()).toMatchObject({ state: 'DISCONNECTED', hardwareVerified: false }); expect(t2.getStatus().detail).toMatch(/unreachable/)
  })
  it('manual disconnect never auto-reconnects', async () => {
    vi.useFakeTimers(); const d = bleDevice(); const t = new BluetoothTransport({ bluetooth: d.bt(async () => d.dev) }); await t.initialize(); await t.connect(); await t.disconnect(); d.drop(); await vi.advanceTimersByTimeAsync(5000)
    expect(t.getStatus().state).toBe('DISCONNECTED'); expect(d.connects()).toBe(1)
  })
})

function fakeBridge(o: { identity?: string; txError?: boolean; failOpens?: number } = {}) {
  const enc = new TextEncoder(), dec = new TextDecoder(); const st = { opens: 0, written: [] as string[], push: (_: string) => {}, end: () => {}, failOpens: o.failOpens ?? 0 }
  const port: Record<string, unknown> = { async close() {} }
  port.open = async () => {
    st.opens++; if (st.opens > 1 && st.failOpens-- > 0) throw new Error('device busy')
    port.readable = new ReadableStream<Uint8Array>({ start(c) { st.push = (s) => c.enqueue(enc.encode(s + '\n')); st.end = () => c.close() } })
    port.writable = new WritableStream<Uint8Array>({ write(ch) { const l = dec.decode(ch).trim(); st.written.push(l); queueMicrotask(() => { if (l === 'AT+INFO') st.push(`+INFO:${o.identity ?? BRIDGE_ID},1.2,1`); else if (l.startsWith('AT+CFG')) st.push('+OK'); else if (l.startsWith('AT+TX')) st.push(o.txError ? '+ERR:BUSY' : '+TXDONE') }) } })
  }
  return { st, serial: { requestPort: async () => port } as unknown as Serial }
}
describe('LoRa transport — packet handling, regulation, reconnection', () => {
  it('airtime matches the Semtech calculator (SF7/125k/CR4-5, 20 B ≈ 56.6 ms; SF12 ≈ 1.3 s for 20 B)', () => {
    expect(loraAirtimeMs(20, { spreadingFactor: 7, bandwidthHz: 125_000, codingRate: 5 })).toBeCloseTo(56.6, 0)
    expect(loraAirtimeMs(20, { spreadingFactor: 12, bandwidthHz: 125_000, codingRate: 5 })).toBeGreaterThan(1200)
  })
  it('region guard-rails reject out-of-band frequency and excess power', () => {
    expect(validateRadio({ ...DEFAULT_LORA_CONFIG }, REGIONS.EU868)).toEqual([]); expect(validateRadio({ ...DEFAULT_LORA_CONFIG, frequencyHz: 915_000_000 }, REGIONS.EU868)[0]).toMatch(/outside/); expect(validateRadio({ ...DEFAULT_LORA_CONFIG, txPowerDbm: 27 }, REGIONS.EU868)[0]).toMatch(/exceeds/)
    const t = new LoRaTransport(); expect(() => t.configure({ frequencyHz: 915_000_000 })).toThrow(/outside/); t.setRegion('US915'); expect(() => t.configure({ frequencyHz: 915_000_000 })).not.toThrow()
  })
  it('refuses to connect with a configuration that violates the region (no AT+CFG ever sent)', async () => {
    const b = fakeBridge(); const t = new LoRaTransport({ serial: b.serial, timeoutMs: 200 }); await t.initialize(); (t as unknown as { config: unknown }).config = { ...DEFAULT_LORA_CONFIG, txPowerDbm: 30 }
    await expect(t.connect()).rejects.toThrow(/exceeds/); expect(b.st.written).toEqual([]); expect(t.getStatus().hardwareVerified).toBe(false)
  })
  it('duty cycle: sliding window defers instead of transmitting over budget', () => {
    const d = new DutyCycleLimiter(0.01); expect(d.waitMs(30_000, 0)).toBe(0); d.record(30_000, 0); expect(d.waitMs(10_000, 1000)).toBeGreaterThan(0) /* 40 s > 36 s budget */; d.record(5_999, 1000); expect(d.waitMs(5_000, 2000)).toBeGreaterThan(0)
    expect(d.waitMs(5_000, 3_600_001)).toBe(0) // window slid
  })
  it('a transmission over the duty-cycle budget is deferred (not failed) and stays queued without burning retries', async () => {
    const b = fakeBridge(); let clock = 1_000_000; const t = new LoRaTransport({ serial: b.serial, timeoutMs: 300, now: () => clock }); await t.initialize(); t.configure({ spreadingFactor: 12 }); await t.connect()
    const big = encodeMessage(msg({ x: 'y'.repeat(300) })); let deferred = 0, ok = 0; for (let i = 0; i < 12; i++) { const r = await t.send(big); r.ok ? ok++ : r.deferred && deferred++ }
    expect(ok).toBeGreaterThan(0); expect(deferred).toBeGreaterThan(0); const r = await t.send(big); expect(r).toMatchObject({ ok: false, deferred: true }); expect(r.retryAfterMs).toBeGreaterThan(0); expect(r.error).toMatch(/Duty-cycle/)
    clock += 3_700_000; expect((await t.send(big)).ok).toBe(true) // budget frees after the window
    // manager integration: deferred result does not consume attempts
    const n = await makeNode('CITIZEN'); n.tr.fail = true; n.tr.send = async () => ({ ok: false, deferred: true, error: 'Duty-cycle limit' }); const m = n.comm.create({ messageType: 'SOS', emergencyId: 'E1', destinationNodeId: COMMAND_CENTER_ID, severity: 'HIGH', payload: {} })
    await n.comm.send(m); await n.comm.idle(); await n.comm.flush(Date.now() + 5000); await n.comm.idle(); const q = (await getDb().messageQueue.get(m.messageId))!; expect(q.attempts).toBe(0); expect(q.state).toBe('PENDING'); expect(q.lastError).toMatch(/Duty/)
  })
  it('reconnects an already-authorised port after the cable is pulled (no chooser) and re-verifies identity', async () => {
    const b = fakeBridge(); const t = new LoRaTransport({ serial: b.serial, timeoutMs: 300, reconnectBaseMs: 5 }); await t.initialize(); await t.connect(); expect(b.st.opens).toBe(1)
    b.st.end(); await new Promise((r) => setTimeout(r, 15)); expect(['CONNECTING', 'CONNECTED']).toContain(t.getStatus().state)
    await new Promise((r) => setTimeout(r, 200)); expect(b.st.opens).toBe(2); expect(t.getStatus()).toMatchObject({ state: 'CONNECTED', hardwareVerified: true }); expect(b.st.written.filter((w) => w === 'AT+INFO')).toHaveLength(2)
  })
  it('gives up after repeated reconnect failures and says so', async () => {
    const b = fakeBridge({ failOpens: 99 }); const t = new LoRaTransport({ serial: b.serial, timeoutMs: 100, reconnectBaseMs: 2 }); await t.initialize(); await t.connect(); b.st.end(); await new Promise((r) => setTimeout(r, 400))
    expect(t.getStatus()).toMatchObject({ state: 'DISCONNECTED', hardwareVerified: false }); expect(t.getStatus().detail).toMatch(/unreachable/)
  })
  it('over-the-air corruption: a bad hex line or foreign fragments are ignored; interleaved fragments from two senders reassemble separately', () => {
    const r = new Reassembler(); const a = fragment(encodeMessage(msg({ x: 'a'.repeat(500) })), 120), b2 = fragment(encodeMessage(msg({ x: 'b'.repeat(500) })), 120)
    const out: Uint8Array[] = []; const n = Math.max(a.length, b2.length); for (let i = 0; i < n; i++) { if (a[i]) { const w = r.push(a[i], 'A'); if (w) out.push(w) } if (b2[i]) { const w = r.push(b2[i], 'B'); if (w) out.push(w) } }
    expect(out).toHaveLength(2); expect(() => r.push(new Uint8Array([9, 9, 9, 9, 9, 9]), 'X')).toThrow()
  })
})
