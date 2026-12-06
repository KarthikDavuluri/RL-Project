import { encodeMessage, decodeMessage, fragment, Reassembler, FrameStreamParser, crc16, ProtocolError, unframe } from '@/communication/MessageSerializer'
import type { WireMessage } from '@/communication/schema'
const msg = (over: Partial<WireMessage> = {}): WireMessage => ({ v: 1, messageId: 'm-12345678', emergencyId: 'EMG-1', sourceNodeId: 'a', destinationNodeId: 'command-center', messageType: 'SOS', timestamp: '2026-01-01T00:00:00.000Z', latitude: 1, longitude: 2, severity: 'CRITICAL', payload: { x: 'y'.repeat(600) }, ttl: 5, hopCount: 0, acknowledged: false, route: ['a'], mac: 'UNSIGNED', ...over })
describe('serialisation', () => {
  it('round-trips a message', () => expect(decodeMessage(encodeMessage(msg()))).toEqual(msg()))
  it('detects corruption via CRC', () => { const f = encodeMessage(msg()); f[20] ^= 1; expect(() => unframe(f)).toThrow(ProtocolError) })
  it('rejects schema violations (ttl 99, bad coords, unknown fields)', () => {
    for (const bad of [msg({ ttl: 99 }), msg({ latitude: 400 }), { ...msg(), evil: 1 } as unknown as WireMessage, msg({ messageType: 'NOPE' as never })]) expect(() => decodeMessage(encodeMessage(bad))).toThrow(ProtocolError)
  })
  it('rejects wrong protocol version', () => { const f = encodeMessage(msg()); f[2] = 9; expect(() => unframe(f)).toThrow(/version/) })
  it('fragments for small MTU and reassembles (any order of completion)', () => {
    const f = encodeMessage(msg()); const frags = fragment(f, 200); expect(frags.length).toBeGreaterThan(1); frags.forEach((x) => expect(x.length).toBeLessThanOrEqual(200))
    const r = new Reassembler(); let out: Uint8Array | null = null; for (const x of frags.reverse()) out = r.push(x, 'p'); expect(out).toEqual(f)
  })
  it('stream parser reframes arbitrary chunking and resyncs after garbage', () => {
    const f = encodeMessage(msg({ payload: {} })); const p = new FrameStreamParser(); const got: Uint8Array[] = []
    const stream = new Uint8Array([9, 9, 9, ...f, ...f]); for (let i = 0; i < stream.length; i += 7) got.push(...p.feed(stream.slice(i, i + 7)))
    expect(got).toHaveLength(2); expect(got[0]).toEqual(f)
  })
  it('crc16 known vector', () => expect(crc16(new TextEncoder().encode('123456789'))).toBe(0x29b1))
})
