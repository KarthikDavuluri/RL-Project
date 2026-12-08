/**
 * Direct device-to-device link (WebRTC data channels) between browsers on the same Wi-Fi or hotspot.
 * Devices find each other through a signalling channel (the local relay); after that, frames go straight from device to
 * device and the link stays up if the relay program stops. No STUN/TURN or any internet server is used.
 * It is NOT a radio mesh: without a shared network there is no link, and a new link cannot be set up without the relay.
 */
import { BaseTransport, type SendResult, type TransportCapabilities } from './TransportInterface'
import { Reassembler, fragment } from './MessageSerializer'

export interface Signal { from: string; to?: string; type: 'hello' | 'offer' | 'answer'; sdp?: string }
export interface SignalChannel {
  signal(s: Signal): Promise<unknown>
  onSignal(cb: (s: Signal) => void): () => void
}
export interface MeshOptions {
  signals: SignalChannel
  peerConnection?: () => RTCPeerConnection
  id?: string; announceMs?: number; gatherMs?: number; setupMs?: number
}

/** Frames above this are split: browsers differ in the largest data-channel message they accept. */
export const MESH_MTU = 16_000
const MAX_PEERS = 8

interface Peer { pc: RTCPeerConnection; ch: RTCDataChannel | null; since: number; parts: Reassembler }

export class MeshLinkTransport extends BaseTransport {
  readonly id = 'mesh' as const
  private peers = new Map<string, Peer>()
  private offSignal: (() => void) | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private joined = new Set<() => void>()
  readonly self: string

  constructor(private opts: MeshOptions) { super(); this.self = opts.id ?? Math.random().toString(36).slice(2, 12).padEnd(8, '0') }

  private supported() { return !!this.opts.peerConnection || typeof RTCPeerConnection !== 'undefined' }
  /** Called when a new device is linked directly: whatever is waiting should be sent now. */
  onPeerJoined(cb: () => void) { this.joined.add(cb); return () => { this.joined.delete(cb) } }
  linkedCount() { return [...this.peers.values()].filter((p) => p.ch?.readyState === 'open').length }

  async initialize() {
    if (!this.supported()) this.setStatus({ state: 'UNSUPPORTED', detail: 'This browser has no direct device links' })
    else if (this.status.state !== 'CONNECTED') this.setStatus({ state: 'DISCONNECTED', detail: 'No device linked directly' })
  }

  async connect() {
    if (!this.supported() || this.offSignal) return
    this.offSignal = this.opts.signals.onSignal((s) => { void this.handle(s).catch(() => this.remove(s.from)) })
    this.timer = setInterval(() => this.announce(), this.opts.announceMs ?? 8000)
    this.announce()
  }

  /** Ask who is there. Harmless when the relay is unreachable. */
  announce(to?: string) { void this.opts.signals.signal({ from: this.self, to, type: 'hello' }).catch(() => undefined) }

  private async handle(s: Signal) {
    if (!s?.from || s.from === this.self || (s.to && s.to !== this.self)) return
    const known = this.peers.get(s.from)
    if (s.type === 'hello') {
      if (known) {
        const stuck = known.ch?.readyState !== 'open' && Date.now() - known.since > (this.opts.setupMs ?? 12_000)
        if (!stuck) return
        this.remove(s.from)
      }
      if (this.peers.size >= MAX_PEERS) return
      // exactly one side offers (the smaller id), so two devices never offer to each other at once
      if (this.self < s.from) await this.offer(s.from)
      else if (!s.to) this.announce(s.from)
    } else if (s.type === 'offer' && s.sdp) {
      this.remove(s.from)
      if (this.peers.size >= MAX_PEERS) return
      const p = this.create(s.from)
      p.pc.ondatachannel = (e) => this.attach(s.from, p, e.channel)
      await p.pc.setRemoteDescription({ type: 'offer', sdp: s.sdp })
      await p.pc.setLocalDescription(await p.pc.createAnswer())
      await this.describe(s.from, p, 'answer')
    } else if (s.type === 'answer' && s.sdp && known) {
      await known.pc.setRemoteDescription({ type: 'answer', sdp: s.sdp })
    }
  }

  private async offer(to: string) {
    const p = this.create(to)
    this.attach(to, p, p.pc.createDataChannel('rescuelink'))
    await p.pc.setLocalDescription(await p.pc.createOffer())
    await this.describe(to, p, 'offer')
  }

  private create(id: string): Peer {
    const pc = this.opts.peerConnection?.() ?? new RTCPeerConnection({ iceServers: [] }) // local addresses only
    const p: Peer = { pc, ch: null, since: Date.now(), parts: new Reassembler() }
    pc.onconnectionstatechange = () => { if ((pc.connectionState === 'failed' || pc.connectionState === 'closed') && this.peers.get(id) === p) this.remove(id) }
    this.peers.set(id, p)
    return p
  }

  /** Send our description once the local addresses are collected (one message, no trickling). */
  private async describe(to: string, p: Peer, type: 'offer' | 'answer') {
    if (p.pc.iceGatheringState !== 'complete') await new Promise<void>((done) => {
      const timer = setTimeout(done, this.opts.gatherMs ?? 2000)
      p.pc.onicegatheringstatechange = () => { if (p.pc.iceGatheringState === 'complete') { clearTimeout(timer); done() } }
    })
    if (this.peers.get(to) !== p) return
    await this.opts.signals.signal({ from: this.self, to, type, sdp: p.pc.localDescription?.sdp })
  }

  private attach(id: string, p: Peer, ch: RTCDataChannel) {
    p.ch = ch; ch.binaryType = 'arraybuffer'
    const opened = () => { if (this.peers.get(id) !== p) return; this.show(); for (const cb of this.joined) cb() }
    ch.onopen = opened
    ch.onclose = () => { if (this.peers.get(id) === p) this.remove(id) }
    ch.onmessage = (e) => {
      try { const whole = p.parts.push(new Uint8Array(e.data as ArrayBuffer), id); if (whole) this.emit(whole) } catch { /* corrupt piece: ignored */ }
    }
    if (ch.readyState === 'open') opened()
  }

  private remove(id: string) {
    const p = this.peers.get(id); if (!p) return
    this.peers.delete(id)
    try { p.ch?.close(); p.pc.close() } catch { /* already closed */ }
    this.show()
  }

  private show() {
    const n = this.linkedCount()
    this.setStatus(n ? { state: 'CONNECTED', hardwareVerified: true, detail: `Linked directly to ${n} device(s)` } : { state: 'DISCONNECTED', hardwareVerified: false, detail: 'No device linked directly' })
  }

  async disconnect() {
    this.offSignal?.(); this.offSignal = null
    if (this.timer) clearInterval(this.timer); this.timer = null
    for (const id of [...this.peers.keys()]) this.remove(id)
  }

  async send(frame: Uint8Array): Promise<SendResult> {
    let sent = 0
    for (const p of this.peers.values()) {
      if (p.ch?.readyState !== 'open') continue
      try { for (const piece of fragment(frame, MESH_MTU)) p.ch.send(piece as unknown as ArrayBuffer); sent++ } catch { /* this link is going down: others may still take it */ }
    }
    if (!sent) return { ok: false, error: 'No device linked directly', deferred: true }
    this.countTx(frame.length)
    return { ok: true }
  }

  getCapabilities(): TransportCapabilities {
    return { id: 'mesh', label: 'Direct device link (Live)', mtu: 65535, broadcast: true, multiHop: true, providesSignalInfo: false, physicalRadio: true, driverImplemented: true, requirements: ['All devices on the same Wi-Fi or hotspot', 'The local relay, to introduce devices to each other'] }
  }
}
