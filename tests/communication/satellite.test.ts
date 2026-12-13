import { SatelliteTransport, SAT_MTU } from '@/communication/SatelliteTransport'
import { encodeMessage, fragment } from '@/communication/MessageSerializer'
import type { WireMessage } from '@/communication/schema'

const sum16 = (b: Uint8Array) => { let s = 0; for (const x of b) s = (s + x) & 0xffff; return s }

/**
 * A simulated Iridium 9603 modem speaking the documented SBD AT commands.
 * This is a test double: it proves the protocol handling, NOT that a real modem or satellite link works.
 */
function fakeModem(o: { model?: string; failSessions?: number; badChecksum?: boolean; bars?: number } = {}) {
  const enc = new TextEncoder(), dec = new TextDecoder()
  const st = { cmds: [] as string[], sent: [] as Uint8Array[], inbox: [] as Uint8Array[], failSessions: o.failSessions ?? 0, mo: new Uint8Array(0), push: (_: Uint8Array) => {} }
  const line = (s: string) => st.push(enc.encode(s + '\r\n'))
  let expectBin = -1, acc = new Uint8Array(0)
  const readable = new ReadableStream<Uint8Array>({ start(c) { st.push = (b) => c.enqueue(b) } })
  const writable = new WritableStream<Uint8Array>({ write(chunk) {
    if (expectBin >= 0) {
      const n = new Uint8Array(acc.length + chunk.length); n.set(acc); n.set(chunk, acc.length); acc = n
      if (acc.length < expectBin + 2) return
      const body = acc.slice(0, expectBin), ck = (acc[expectBin] << 8) | acc[expectBin + 1]; expectBin = -1; acc = new Uint8Array(0)
      queueMicrotask(() => { if (o.badChecksum || ck !== sum16(body)) { line('2'); line('OK') } else { st.mo = body; line('0'); line('OK') } })
      return
    }
    const cmd = dec.decode(chunk).trim(); st.cmds.push(cmd)
    queueMicrotask(() => {
      if (cmd === 'ATE0' || cmd === 'AT&K0' || cmd === 'AT+SBDMTA=1' || cmd === 'AT+SBDD0') line('OK')
      else if (cmd === 'AT+CGMM') { line(o.model ?? 'IRIDIUM 9600 Family SBD Transceiver'); line('OK') }
      else if (cmd === 'AT+CGSN') { line('300234010753370'); line('OK') }
      else if (cmd === 'AT+CSQ') { line(`+CSQ:${o.bars ?? 4}`); line('OK') }
      else if (cmd.startsWith('AT+SBDWB=')) { expectBin = Number(cmd.split('=')[1]); line('READY') }
      else if (cmd === 'AT+SBDIX') {
        if (st.failSessions > 0) { st.failSessions--; line('+SBDIX: 32, 5, 2, 0, 0, 0'); line('OK'); return }
        if (st.mo.length) { st.sent.push(st.mo); st.mo = new Uint8Array(0) }
        const next = st.inbox[0]
        line(`+SBDIX: 0, 6, ${next ? 1 : 0}, 1, ${next?.length ?? 0}, ${Math.max(0, st.inbox.length - 1)}`); line('OK')
      } else if (cmd === 'AT+SBDRB') {
        const m = st.inbox.shift()!; const out = new Uint8Array(m.length + 4); out[0] = m.length >> 8; out[1] = m.length & 255; out.set(m, 2); const s = sum16(m); out[m.length + 2] = s >> 8; out[m.length + 3] = s & 255
        st.push(out); line('OK')
      } else line('ERROR')
    })
  } })
  const port = { open: async () => undefined, close: async () => undefined, readable, writable }
  return { st, ring: () => line('SBDRING'), serial: { requestPort: async () => port } as unknown as Serial }
}
const frame = (n: number, v = 7) => new Uint8Array(n).fill(v)

describe('Satellite modem adapter (Iridium SBD) — simulated modem only', () => {
  it('UNSUPPORTED without Web Serial, never pretends to be connected', async () => {
    const t = new SatelliteTransport({ serial: undefined }); await t.initialize()
    expect(t.getStatus()).toMatchObject({ state: 'UNSUPPORTED', hardwareVerified: false }); expect((await t.send(frame(5))).ok).toBe(false)
  })
  it('refuses a port that is not an Iridium modem', async () => {
    const m = fakeModem({ model: 'Arduino Uno' }); const t = new SatelliteTransport({ serial: m.serial }); await t.initialize()
    await expect(t.connect()).rejects.toThrow(/not an Iridium/); expect(t.getStatus()).toMatchObject({ state: 'ERROR', hardwareVerified: false })
  })
  it('connects only after the modem identifies itself, reads IMEI and signal', async () => {
    const m = fakeModem({ bars: 3 }); const t = new SatelliteTransport({ serial: m.serial }); await t.initialize(); await t.connect()
    expect(t.getStatus()).toMatchObject({ state: 'CONNECTED', hardwareVerified: true, deviceId: '300234010753370' }); expect(t.getStatus().detail).toMatch(/signal 3\/5/)
    expect(m.st.cmds).toEqual(expect.arrayContaining(['AT+CGMM', 'AT+CGSN', 'AT+SBDMTA=1'])); await t.disconnect()
  })
  it('sends a frame: loads it with a checksum, then starts a satellite session', async () => {
    const m = fakeModem(); const t = new SatelliteTransport({ serial: m.serial }); await t.initialize(); await t.connect()
    expect(await t.send(frame(120))).toEqual({ ok: true }); expect(m.st.sent).toHaveLength(1); expect(m.st.sent[0]).toEqual(frame(120))
    expect(m.st.cmds).toEqual(expect.arrayContaining(['AT+SBDWB=120', 'AT+SBDIX'])); await t.disconnect()
  })
  it('splits a frame bigger than one satellite message into pieces', async () => {
    const m = fakeModem(); const t = new SatelliteTransport({ serial: m.serial }); await t.initialize(); await t.connect()
    expect((await t.send(frame(600))).ok).toBe(true); expect(m.st.sent.length).toBeGreaterThan(1); expect(m.st.sent.every((p) => p.length <= SAT_MTU)).toBe(true); await t.disconnect()
  })
  it('retries a failed session and reports failure honestly (no sky view)', async () => {
    const m1 = fakeModem({ failSessions: 2 }); const t1 = new SatelliteTransport({ serial: m1.serial }); await t1.initialize(); await t1.connect()
    expect((await t1.send(frame(50))).ok).toBe(true); await t1.disconnect()
    const m2 = fakeModem({ failSessions: 99, bars: 0 }); const t2 = new SatelliteTransport({ serial: m2.serial }); await t2.initialize(); await t2.connect()
    const r = await t2.send(frame(50)); expect(r.ok).toBe(false); expect(r.error).toMatch(/signal 0\/5/); expect(m2.st.sent).toHaveLength(0); await t2.disconnect()
  })
  it('a checksum the modem rejects is a failed send, not a silent success', async () => {
    const m = fakeModem({ badChecksum: true }); const t = new SatelliteTransport({ serial: m.serial }); await t.initialize(); await t.connect()
    const r = await t.send(frame(40)); expect(r.ok).toBe(false); expect(r.error).toMatch(/checksum/); await t.disconnect()
  })
  it('receives: a ring alert pulls the waiting message and passes it on', async () => {
    const m = fakeModem(); const t = new SatelliteTransport({ serial: m.serial }); await t.initialize(); await t.connect()
    const got: Uint8Array[] = []; t.receive((d) => got.push(d))
    const msg: WireMessage = { v: 1, messageId: 'm-sat00001', emergencyId: 'E1', sourceNodeId: 'far', destinationNodeId: 'cc', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 17.4, longitude: 78.5, severity: 'HIGH', payload: { note: 'x'.repeat(400) }, ttl: 5, hopCount: 0, route: ['far'] } as unknown as WireMessage
    const f = encodeMessage(msg); const pieces = fragment(f, SAT_MTU); expect(pieces.length).toBeGreaterThan(1)
    m.st.inbox.push(frame(30, 9)); m.st.inbox.push(...pieces); m.ring() // junk first: dropped, never crashes the link
    await vi.waitFor(() => expect(got).toHaveLength(1)); expect(got[0]).toEqual(f); expect(m.st.inbox).toHaveLength(0); await t.disconnect()
  })
  it('only emergency traffic is allowed on the paid satellite link', () => {
    expect(new SatelliteTransport().getCapabilities().carries).toEqual(['SOS', 'ACK', 'STATUS_UPDATE'])
    expect(new SatelliteTransport().getCapabilities().requirements.join(' ')).toMatch(/Not validated with real hardware/)
  })
})
