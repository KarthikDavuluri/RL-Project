/**
 * Wire format (documented in docs/COMMUNICATION_PROTOCOL.md):
 *   Message  -> canonical UTF-8 JSON (WireMessage, schema v1)
 *   Frame    -> 'R' 'L' | ver(1) | len(2, BE) | crc16-ccitt(2, BE) | body
 *   Fragment -> 'R' 'F' | frameId(1) | idx(1) | total(1) | chunk       (for MTU-limited links, e.g. LoRa)
 */
import { wireMessageSchema, type WireMessage, PROTOCOL_VERSION } from './schema'

const enc = new TextEncoder(), dec = new TextDecoder()
export class ProtocolError extends Error {}

export function crc16(bytes: Uint8Array): number {
  let crc = 0xffff
  for (const b of bytes) {
    crc ^= b << 8
    for (let i = 0; i < 8; i++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff
  }
  return crc
}
export function serialize(m: WireMessage): Uint8Array { return enc.encode(JSON.stringify(m)) }
/** Parse + schema-validate untrusted bytes. Throws ProtocolError on anything malformed. */
export function deserialize(bytes: Uint8Array): WireMessage {
  let obj: unknown
  try { obj = JSON.parse(dec.decode(bytes)) } catch { throw new ProtocolError('Malformed JSON') }
  const r = wireMessageSchema.safeParse(obj)
  if (!r.success) throw new ProtocolError(`Schema validation failed: ${r.error.issues[0]?.path.join('.')} ${r.error.issues[0]?.message}`)
  return r.data
}
export function frame(body: Uint8Array): Uint8Array {
  if (body.length > 0xffff) throw new ProtocolError('Frame too large')
  const out = new Uint8Array(7 + body.length)
  out.set([0x52, 0x4c, PROTOCOL_VERSION, body.length >> 8, body.length & 255])
  const c = crc16(body)
  out[5] = c >> 8; out[6] = c & 255
  out.set(body, 7)
  return out
}
export function unframe(buf: Uint8Array): Uint8Array {
  if (buf.length < 7 || buf[0] !== 0x52 || buf[1] !== 0x4c) throw new ProtocolError('Bad frame magic')
  if (buf[2] !== PROTOCOL_VERSION) throw new ProtocolError(`Unsupported protocol version ${buf[2]}`)
  const len = (buf[3] << 8) | buf[4]
  if (buf.length !== 7 + len) throw new ProtocolError('Frame length mismatch')
  const body = buf.slice(7)
  if (crc16(body) !== ((buf[5] << 8) | buf[6])) throw new ProtocolError('Frame CRC mismatch')
  return body
}
export const encodeMessage = (m: WireMessage) => frame(serialize(m))
export const decodeMessage = (buf: Uint8Array) => deserialize(unframe(buf))

let nextFrameId = 0
export function fragment(framed: Uint8Array, mtu: number): Uint8Array[] {
  if (framed.length <= mtu) return [framed]
  const room = mtu - 5
  if (room < 8) throw new ProtocolError('MTU too small')
  const total = Math.ceil(framed.length / room)
  if (total > 255) throw new ProtocolError('Message needs too many fragments')
  const id = nextFrameId++ & 255
  return Array.from({ length: total }, (_, i) => {
    const chunk = framed.slice(i * room, (i + 1) * room)
    const f = new Uint8Array(5 + chunk.length)
    f.set([0x52, 0x46, id, i, total]); f.set(chunk, 5)
    return f
  })
}
/** Re-assembles fragments; passes un-fragmented frames straight through. Stale partials are dropped. */
export class Reassembler {
  private parts = new Map<string, { chunks: (Uint8Array | undefined)[]; at: number }>()
  constructor(private ttlMs = 30_000) {}
  push(buf: Uint8Array, source = ''): Uint8Array | null {
    const now = Date.now()
    for (const [k, v] of this.parts) if (now - v.at > this.ttlMs) this.parts.delete(k)
    if (buf[0] === 0x52 && buf[1] === 0x4c) return buf
    if (buf[0] !== 0x52 || buf[1] !== 0x46 || buf.length < 6) throw new ProtocolError('Unknown packet')
    const [, , id, idx, total] = buf
    if (total === 0 || idx >= total) throw new ProtocolError('Bad fragment header')
    const key = `${source}:${id}`
    const e = this.parts.get(key) ?? { chunks: new Array(total).fill(undefined), at: now }
    if (e.chunks.length !== total) { this.parts.delete(key); throw new ProtocolError('Fragment total mismatch') }
    e.chunks[idx] = buf.slice(5); e.at = now
    this.parts.set(key, e)
    if (e.chunks.some((c) => !c)) return null
    this.parts.delete(key)
    const len = e.chunks.reduce((n, c) => n + c!.length, 0)
    const out = new Uint8Array(len); let o = 0
    for (const c of e.chunks) { out.set(c!, o); o += c!.length }
    return out
  }
}

/** Re-frames a byte stream (e.g. BLE notification chunks) into complete RL frames; resyncs on garbage. */
export class FrameStreamParser {
  private buf = new Uint8Array(0)
  feed(chunk: Uint8Array): Uint8Array[] {
    const merged = new Uint8Array(this.buf.length + chunk.length)
    merged.set(this.buf); merged.set(chunk, this.buf.length)
    this.buf = merged
    const out: Uint8Array[] = []
    for (;;) {
      let i = 0
      while (i + 1 < this.buf.length && !(this.buf[i] === 0x52 && (this.buf[i + 1] === 0x4c))) i++
      if (i > 0) this.buf = this.buf.slice(i)
      if (this.buf.length < 5) break
      const total = 7 + ((this.buf[3] << 8) | this.buf[4])
      if (total > 8192) { this.buf = this.buf.slice(2); continue }
      if (this.buf.length < total) break
      out.push(this.buf.slice(0, total)); this.buf = this.buf.slice(total)
    }
    if (this.buf.length > 16384) this.buf = new Uint8Array(0)
    return out
  }
}
