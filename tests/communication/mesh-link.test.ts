import { MeshLinkTransport, MESH_MTU, type Signal, type SignalChannel } from '@/communication/MeshLinkTransport'
import { CommunicationManager } from '@/communication/CommunicationManager'
import { MemoryDedup } from '@/communication/MessageDeduplication'
import { NodeRegistry } from '@/communication/NodeRegistry'
import { encodeMessage, decodeMessage, frame } from '@/communication/MessageSerializer'
import { seal } from '@/communication/MessageEncryption'
import { getActiveKeys } from '@/security/keyring'
import { COMMAND_CENTER_ID } from '@/communication/schema'
import { CaptureTransport, makeNode, newKey } from '../helpers'

/** Test doubles for the browser's WebRTC objects and for the relay that introduces devices. No network is used. */
class FakeChannel {
  readyState: 'connecting' | 'open' | 'closed' = 'connecting'; binaryType = 'blob'; other: FakeChannel | null = null
  onopen: (() => void) | null = null; onclose: (() => void) | null = null; onmessage: ((e: { data: ArrayBuffer }) => void) | null = null
  largest = 0
  send(d: Uint8Array) { this.largest = Math.max(this.largest, d.length); const copy = d.slice().buffer; queueMicrotask(() => this.other?.onmessage?.({ data: copy as ArrayBuffer })) }
  close() { if (this.readyState === 'closed') return; this.readyState = 'closed'; const o = this.other; queueMicrotask(() => { this.onclose?.(); o?.close() }) }
}
class FakeNet {
  private pcs = new Map<string, FakePC>(); private n = 0; channels: FakeChannel[] = []
  create = () => { const id = `pc${++this.n}`; const pc = new FakePC(this, id); this.pcs.set(id, pc); return pc as unknown as RTCPeerConnection }
  open(offerer: string, answerer: string) {
    const a = this.pcs.get(offerer)!, b = this.pcs.get(answerer)!, here = a.channel!, there = new FakeChannel()
    here.other = there; there.other = here; this.channels.push(here, there)
    b.ondatachannel?.({ channel: there }); here.readyState = there.readyState = 'open'; here.onopen?.(); there.onopen?.()
  }
}
class FakePC {
  iceGatheringState = 'complete'; connectionState = 'new'; localDescription: { sdp: string } | null = null; channel: FakeChannel | null = null
  ondatachannel: ((e: { channel: FakeChannel }) => void) | null = null
  constructor(private net: FakeNet, readonly id: string) {}
  createDataChannel() { return (this.channel = new FakeChannel()) }
  async createOffer() { return { type: 'offer', sdp: this.id } }
  async createAnswer() { return { type: 'answer', sdp: this.id } }
  async setLocalDescription(d: { sdp: string }) { this.localDescription = d }
  async setRemoteDescription(d: { type: string; sdp: string }) { if (d.type === 'answer') this.net.open(this.id, d.sdp) }
  close() { this.channel?.close() }
}
class FakeRelay {
  up = true; private seen = new Map<string, (s: Signal) => void>()
  channel(id: string): SignalChannel {
    return {
      signal: async (s) => { if (this.up) for (const [other, cb] of this.seen) if (other !== id) queueMicrotask(() => cb(s)) },
      onSignal: (cb) => { this.seen.set(id, cb); return () => { this.seen.delete(id) } },
    }
  }
}
const settle = () => new Promise((r) => setTimeout(r, 20))
const net = () => ({ rtc: new FakeNet(), relay: new FakeRelay() })
async function device(id: string, w: ReturnType<typeof net>) {
  const t = new MeshLinkTransport({ id, signals: w.relay.channel(id), peerConnection: w.rtc.create, announceMs: 60_000 })
  await t.initialize()
  const got: Uint8Array[] = []; t.receive((d) => got.push(d))
  return { t, got }
}
const bytes = (n: number) => frame(Uint8Array.from({ length: n }, (_, i) => i % 251))

describe('direct device link (WebRTC) transport', () => {
  const open: MeshLinkTransport[] = []
  afterEach(async () => { for (const t of open.splice(0)) await t.disconnect() })
  async function pair(w = net()) {
    const a = await device('aaaaaaaa', w), b = await device('bbbbbbbb', w); open.push(a.t, b.t)
    await a.t.connect(); await b.t.connect(); await settle()
    return { w, a, b }
  }
  it('links two devices once, and frames go both ways', async () => {
    const { w, a, b } = await pair()
    expect(a.t.getStatus()).toMatchObject({ state: 'CONNECTED', detail: 'Linked directly to 1 device(s)' }); expect(b.t.linkedCount()).toBe(1)
    expect(w.rtc.channels).toHaveLength(2) // one link, not one from each side
    expect((await a.t.send(bytes(10))).ok).toBe(true); expect((await b.t.send(bytes(11))).ok).toBe(true); await settle()
    expect(b.got).toEqual([bytes(10)]); expect(a.got).toEqual([bytes(11)])
  })
  it('splits a large frame and puts it back together', async () => {
    const { w, a, b } = await pair()
    await a.t.send(bytes(60_000)); await settle()
    expect(b.got).toEqual([bytes(60_000)]); expect(Math.max(...w.rtc.channels.map((c) => c.largest))).toBeLessThanOrEqual(MESH_MTU)
  })
  it('keeps working after the relay that introduced them stops', async () => {
    const { w, a, b } = await pair()
    w.relay.up = false; a.t.announce(); await settle()
    expect((await a.t.send(bytes(9))).ok).toBe(true); await settle(); expect(b.got).toHaveLength(1)
  })
  it('cannot link new devices without the relay, and says nothing was sent', async () => {
    const w = net(); w.relay.up = false
    const { a } = await pair(w)
    expect(a.t.linkedCount()).toBe(0); expect(await a.t.send(bytes(9))).toMatchObject({ ok: false, deferred: true })
  })
  it('notices when the other device leaves, and links again when it returns', async () => {
    const { a, b } = await pair()
    await b.t.disconnect(); await settle(); expect(a.t.getStatus().state).toBe('DISCONNECTED')
    await b.t.connect(); await settle(); expect(a.t.linkedCount()).toBe(1)
  })
  it('reports unsupported where the browser has no WebRTC', async () => {
    const t = new MeshLinkTransport({ signals: new FakeRelay().channel('x') })
    await t.initialize(); expect(t.getStatus().state).toBe('UNSUPPORTED')
  })
})

describe('relaying over the direct link', () => {
  it('a middle device passes a packet on over the SAME link, even with another link up', async () => {
    const key = newKey()
    const cit = await makeNode('CITIZEN', { key, nodeId: 'cit' }), mid = await makeNode('RELAY', { key, nodeId: 'mid' })
    class Hop extends CaptureTransport { override readonly id = 'mesh' as never; override getCapabilities() { return { ...super.getCapabilities(), id: 'mesh' as const, multiHop: true } } }
    const hop = new Hop(), other = new CaptureTransport(); 
    mid.use()
    const comm = new CommunicationManager({ nodeId: 'mid', nodeType: 'RELAY', name: 'mid', transports: [other, hop], dedup: new MemoryDedup(), registry: new NodeRegistry(false), persistRoutes: false })
    await comm.start(); await hop.connect(); await other.connect()
    cit.use()
    // as heard by `mid`: a message that has already made one hop
    const m = cit.comm.create({ messageType: 'SOS', emergencyId: 'e-1', destinationNodeId: COMMAND_CENTER_ID, severity: 'CRITICAL', payload: {} })
    const heard = encodeMessage({ ...(await seal(m, await getActiveKeys())), route: ['cit', 'first'], hopCount: 1, ttl: 4 })
    mid.use(); hop.sent.length = 0; other.sent.length = 0
    await comm.onFrame('mesh' as never, heard); await comm.idle(); await comm.flush(Date.now() + 5000); await comm.idle() // relays wait briefly before passing on
    const relayed = hop.sent.map((f) => decodeMessage(f)).filter((x) => x.messageType === 'SOS')
    expect(relayed).toHaveLength(1); expect(relayed[0].route).toEqual(['cit', 'first', 'mid']); expect(relayed[0].ttl).toBe(3)
    comm.stop()
  })
})
