import type { NodeType, Severity } from '@/types'
import { getDb } from '@/database/db'
import { getSetting, setSetting } from '@/database/settings'
import { audit } from '@/database/audit'
import { uid, nowIso } from '@/utils/id'
import { INITIAL_TTL, PAYLOAD_SCHEMAS, PROTOCOL_VERSION, BROADCAST_ID, type WireMessage } from './schema'
import type { Transport, TransportId, TransportStatus } from './TransportInterface'
import { Reassembler, decodeMessage, encodeMessage, ProtocolError } from './MessageSerializer'
import { canonicalBytes, open, seal, verify } from './MessageEncryption'
import { getActiveKeys, getKeysForVersion, activeVersion, retireExpired } from '@/security/keyring'
import { authenticateSender, senderAllowed, isRevoked, getTrust, signBytes, getAuthority, type SenderAuth } from '@/security/identity'
import { applyKeyUpdate, applyCrl, buildKeyUpdate, isSelfRevoked } from '@/security/provisioning'
import { DbDedup, type DedupStore } from './MessageDeduplication'
import { NodeRegistry } from './NodeRegistry'
import { route, isSimulatedId, isCriticalSos } from './MeshRouter'
import { RouteTable } from './RouteTable'
import { buildAck, buildRelayNotice, ackAllowed, type AckStage } from './MessageAcknowledgement'
import * as Q from './MessageQueue'

export interface InboundMeta { transport: TransportId; verified: boolean; senderAuth: SenderAuth; keyVersion: number; duplicate: boolean; rssi?: number; hops: number; route: string[] }
/** What happened to one received frame (used by the QR import screen to tell the user the truth). */
export type FrameOutcome = { result: 'delivered' | 'relayed' | 'duplicate' | 'incomplete' } | { result: 'rejected'; reason: string }
export type InboundHandler = (msg: WireMessage, meta: InboundMeta) => Promise<void> | void
export type QueueEvent =
  | { type: 'queued'; messageId: string; emergencyId: string; messageType: string }
  | { type: 'transmitting'; messageId: string; emergencyId: string; messageType: string; via: TransportId[] }
  | { type: 'failed'; messageId: string; emergencyId: string; messageType: string; error: string }
export interface CommSnapshot {
  nodeId: string; transports: Record<TransportId, TransportStatus | undefined>
  meshActive: boolean; peers: number; pending: number; failed: number; lastSync: number | null; droppedInvalid: number
  keyVersion: number | null; authorityPinned: boolean; unknownKeyDrops: number; selfRevoked: boolean
}
export interface ManagerOptions {
  nodeId: string; nodeType: NodeType; name: string; transports: Transport[]
  aliases?: () => string[]; position?: () => { lat: number; lng: number } | undefined
  dedup?: DedupStore; registry?: NodeRegistry; persistRoutes?: boolean; flushIntervalMs?: number; helloIntervalMs?: number
  /**
   * Strict mode (always on in the app): every message except the HELLO beacon must carry a valid signature from a certificate
   * issued by the pinned authority and not revoked. Anything else is dropped and logged before it touches the database.
   * Off only for the legacy shared-key protocol tests. The Disaster Simulator never goes through this class.
   */
  requireSignature?: boolean
  /**
   * Owner's choice, on in the app: an SOS from a phone that was never provisioned (no key, no certificate) is still
   * accepted and shown as Unverified. No other message type is affected, and nothing is acknowledged back, because an
   * unprovisioned phone cannot tell a real receipt from a forged one. Altered, half-signed or revoked packets stay refused.
   */
  allowUnverifiedSos?: boolean
}

export class CommunicationManager {
  readonly registry: NodeRegistry
  readonly routes: RouteTable
  private inbox: Promise<unknown> = Promise.resolve()
  private dedup: DedupStore
  private transports = new Map<TransportId, Transport>()
  private reasm = new Map<TransportId, Reassembler>()
  private handlers = new Set<InboundHandler>()
  private queueListeners = new Set<(e: QueueEvent) => void>()
  private snapListeners = new Set<(s: CommSnapshot) => void>()
  private offs: (() => void)[] = []
  private timers: ReturnType<typeof setInterval>[] = []
  private pollTimers: ReturnType<typeof setInterval>[] = []
  private powerSave = false
  private lastSync: number | null = null
  private dropped = 0
  private selfRev = false; private keyVer: number | null = null; private pinned = false; private keyDrops = 0
  private lagNotified = new Map<string, number>()
  private snapshot: CommSnapshot

  constructor(readonly opts: ManagerOptions) {
    this.registry = opts.registry ?? new NodeRegistry()
    this.routes = new RouteTable(opts.persistRoutes !== false)
    this.dedup = opts.dedup ?? new DbDedup()
    for (const t of opts.transports) this.transports.set(t.id, t)
    this.snapshot = this.compute(0, 0)
  }
  get nodeId() { return this.opts.nodeId }
  identity() { return { nodeId: this.opts.nodeId, nodeType: this.opts.nodeType, aliases: this.opts.aliases?.() ?? [] } }
  getTransport(id: TransportId) { return this.transports.get(id) }

  async start() {
    await this.registry.load(); await this.routes.load()
    const rec = await Q.recoverQueue(); if (rec.recovered || rec.expired) await audit('comm.recover', { detail: `${rec.recovered} requeued, ${rec.expired} expired` })
    await getDb().messageQueue.where('state').anyOf(['PENDING', 'AWAITING_ACK']).modify((q) => { q.nextAttemptAt = Math.min(q.nextAttemptAt, Date.now()) }) // after a restart we cannot know what was lost: retry now, don't wait out the old back-off
    this.lastSync = await getSetting<number | null>('comm.lastSync', null)
    for (const t of this.transports.values()) {
      await t.initialize()
      this.reasm.set(t.id, new Reassembler())
      this.offs.push(t.receive((data, meta) => void this.onFrame(t.id, data, meta.rssi)))
      // React to LINK changes only. Sending also updates the status (traffic counters); announcing on those would loop forever.
      let link = ''
      this.offs.push(t.onStatusChange((s) => {
        void this.refresh()
        const next = `${s.state}|${s.hardwareVerified}|${s.detail}`; if (next === link) return
        const wasUp = link.startsWith('CONNECTED|'); link = next
        if (s.state === 'CONNECTED' && !wasUp) { // a NEW path opened (e.g. satellite came up): retry waiting messages now, not after their back-off
          void getDb().messageQueue.where('state').anyOf(['PENDING', 'AWAITING_ACK']).modify((q) => { q.nextAttemptAt = Math.min(q.nextAttemptAt, Date.now()) }).catch(() => undefined).then(() => this.flush())
          void this.sendHello()
        } else void this.flush()
      }))
    }
    this.startPolling()
    const first = setTimeout(() => void this.sendHello(), 1500); this.timers.push(first as unknown as ReturnType<typeof setInterval>) // announce quickly after start
    this.timers.push(setInterval(() => { this.routes.prune() }, 60_000))
    await this.refresh()
  }
  /** Resolves when all in-flight sends/receives have finished (used by tests and orderly shutdown). */
  async idle() { for (let i = 0; i < 20; i++) { await Promise.all([this.flushP, this.inbox]); if (!this.flushP) break } }
  stop() { this.offs.forEach((o) => o()); this.offs = []; this.timers.forEach(clearInterval); this.timers = []; this.pollTimers.forEach(clearInterval); this.pollTimers = [] }

  /** How often the queue is retried and the beacon is sent. */
  pollIntervals() { return { flushMs: (this.opts.flushIntervalMs ?? 3000) * (this.powerSave ? 5 : 1), helloMs: (this.opts.helloIntervalMs ?? 30_000) * (this.powerSave ? 2 : 1) } }
  private startPolling() {
    this.pollTimers.forEach(clearInterval)
    const { flushMs, helloMs } = this.pollIntervals()
    this.pollTimers = [setInterval(() => void this.flush(), flushMs), setInterval(() => void this.sendHello(), helloMs)]
  }
  /** Blackout / low-battery mode: poll less often. New messages are still sent immediately. */
  setPowerSave(on: boolean) { if (this.powerSave === on) return; this.powerSave = on; if (this.pollTimers.length) this.startPolling() }

  onMessage(h: InboundHandler) { this.handlers.add(h); return () => { this.handlers.delete(h) } }
  onQueueEvent(h: (e: QueueEvent) => void) { this.queueListeners.add(h); return () => { this.queueListeners.delete(h) } }
  subscribe(h: (s: CommSnapshot) => void) { this.snapListeners.add(h); h(this.snapshot); return () => { this.snapListeners.delete(h) } }
  getSnapshot() { return this.snapshot }

  private compute(pending: number, failed: number): CommSnapshot {
    const tr: CommSnapshot['transports'] = { bluetooth: undefined, lora: undefined, local: undefined, wifi: undefined, mesh: undefined, qr: undefined, satellite: undefined }
    for (const [id, t] of this.transports) tr[id] = t.getStatus()
    const peers = this.registry.online().filter((n) => n.id !== this.opts.nodeId).length
    const anyUp = [...this.transports.values()].some((t) => t.getStatus().state === 'CONNECTED')
    return { nodeId: this.opts.nodeId, transports: tr, meshActive: anyUp && peers > 0, peers, pending, failed, lastSync: this.lastSync, droppedInvalid: this.dropped, keyVersion: this.keyVer, authorityPinned: this.pinned, unknownKeyDrops: this.keyDrops, selfRevoked: this.selfRev }
  }
  async refresh() {
    const c = await Q.counts()
    try { this.keyVer = await activeVersion(); this.pinned = !!(await getTrust()); this.selfRev = await isSelfRevoked() } catch { /* vault unavailable */ }
    this.snapshot = this.compute(c.pending + c.awaitingAck, c.failed)
    for (const l of this.snapListeners) l(this.snapshot)
  }
  private connected() { return [...this.transports.values()].filter((t) => t.getStatus().state === 'CONNECTED') }

  /** Compose an unsealed message with protocol defaults (ttl=5, hop=0, route=[me]). */
  create(p: Pick<WireMessage, 'messageType' | 'emergencyId' | 'destinationNodeId' | 'severity' | 'payload'> & Partial<Pick<WireMessage, 'latitude' | 'longitude' | 'ttl' | 'messageId'>>): WireMessage {
    const pos = this.opts.position?.()
    return {
      v: PROTOCOL_VERSION, messageId: p.messageId ?? uid('msg'), emergencyId: p.emergencyId, sourceNodeId: this.opts.nodeId,
      destinationNodeId: p.destinationNodeId, messageType: p.messageType, timestamp: nowIso(),
      latitude: p.latitude ?? pos?.lat ?? 0, longitude: p.longitude ?? pos?.lng ?? 0, severity: p.severity,
      payload: p.payload, ttl: p.ttl ?? INITIAL_TTL, hopCount: 0, acknowledged: false, route: [this.opts.nodeId], mac: '',
    }
  }

  /** Persist + queue a message for delivery (steps 1-3 of the mesh algorithm) and kick the sender. */
  async send(msg: WireMessage, opts: { keyVersion?: number } = {}) {
    const keys = (opts.keyVersion ? await getKeysForVersion(opts.keyVersion) : null) ?? (await getActiveKeys())
    const hint = isCriticalSos(msg) ? undefined : this.routes.nextHopFor(msg.destinationNodeId) // critical SOS: never directed
    const sealed = { ...(await this.signEnvelope(await seal(msg, keys))), ...(hint ? { nh: hint } : {}) }
    await this.dedup.add(sealed.messageId) // never re-process our own message if it echoes back
    const db = getDb()
    await db.transaction('rw', db.messages, db.messageQueue, async () => {
      await db.messages.put({ messageId: sealed.messageId, emergencyId: sealed.emergencyId, direction: 'OUT', messageType: sealed.messageType, severity: sealed.severity, sourceNodeId: sealed.sourceNodeId, destinationNodeId: sealed.destinationNodeId, envelope: { ...sealed, payload: msg.payload, enc: undefined }, receivedAt: nowIso(), route: sealed.route })
      await Q.enqueue(sealed, 'ORIGIN')
    })
    this.fire({ type: 'queued', messageId: sealed.messageId, emergencyId: sealed.emergencyId, messageType: sealed.messageType })
    await this.refresh()
    void this.flush()
    return sealed
  }

  /** Node authentication: sign the same canonical bytes the MAC covers, and attach our authority-issued certificate. */
  private async signEnvelope(sealed: WireMessage): Promise<WireMessage> {
    if (sealed.mac === 'UNSIGNED' || sealed.messageType === 'HELLO') return sealed
    const [trust, sig] = await Promise.all([getTrust(), signBytes(canonicalBytes(sealed))])
    return trust && sig ? { ...sealed, sig, cert: JSON.stringify(trust.cert) } : sealed
  }
  /** The copy of a held packet to hand over by QR (signed now if it was queued before provisioning). */
  async forHandover(env: WireMessage): Promise<WireMessage> { return env.sig ? env : this.signLate(env) }
  /** A message queued before this device was provisioned is sealed and signed now, so an early SOS is not lost. */
  private async signLate(env: WireMessage): Promise<WireMessage> {
    if (env.messageType === 'HELLO' || !(await getTrust())) return env
    const keys = await getActiveKeys(); if (!keys) return env
    try {
      const plain = env.enc ? await open(env, await getKeysForVersion(env.kv ?? 1)) : env
      const { enc: _enc, kv: _kv, sig: _sig, cert: _cert, ...base } = plain
      const signed = await this.signEnvelope(await seal({ ...base, mac: '' }, keys))
      if (!signed.sig) return env
      await getDb().messageQueue.update(env.messageId, { envelope: signed })
      return signed
    } catch { return env }
  }
  private fire(e: QueueEvent) { for (const l of this.queueListeners) l(e) }

  /** Try to transmit everything that is due. Messages are kept (and retried) if no transport accepts them. */
  flush(now = Date.now()): Promise<void> {
    if (this.flushP) { this.rerun = Math.max(this.rerun ?? 0, now); return this.flushP }
    this.flushP = (async () => {
      let t = now
      for (;;) { this.rerun = null; await this.flushOnce(t); if (this.rerun === null) break; t = this.rerun }
    })().finally(() => { this.flushP = null })
    return this.flushP
  }
  private flushP: Promise<void> | null = null
  private rerun: number | null = null
  private async flushOnce(now: number) {
    try {
      for (const e of await Q.expireOld(now)) this.fire({ type: 'failed', messageId: e.messageId, emergencyId: e.envelope.emergencyId, messageType: e.envelope.messageType, error: 'expired' })
      const items = await Q.due(now)
      const live = this.connected()
      for (const item of items) {
        if (live.length === 0) { await Q.markFailedAttempt(item, 'No connected communication transport', false, now); continue }
        let framed: Uint8Array
        // first attempt may be directed by a learned route; every retry floods (hint dropped) so a stale route cannot strand a message
        if (item.attempts >= 1 && item.envelope.nh && item.kind === 'ORIGIN') this.routes.reportFailure(item.envelope.destinationNodeId, item.envelope.nh) // directed copy produced no ACK
        if (this.opts.requireSignature && item.kind === 'ORIGIN' && !item.envelope.sig) item.envelope = await this.signLate(item.envelope)
        const env = { ...item.envelope, ...(item.attempts >= 1 && item.envelope.nh ? { nh: undefined } : {}), ...(item.kind === 'ORIGIN' ? { rt: Math.min(2_000_000_000, Math.max(0, Math.round(now - item.createdAt))) } : {}) }
        try { framed = encodeMessage(env) } catch (e) { await Q.markFailedAttempt(item, (e as Error).message, true, now); continue }
        const sentOn: TransportId[] = []; let lastErr = ''; let deferred = false
        for (const t of live) {
          const carries = t.getCapabilities().carries
          if (carries && !carries.includes(item.envelope.messageType)) continue
          if (item.kind === 'RELAY' && item.envelope.route.length > 1 && this.ingress.get(item.messageId) === t.id && live.length > 1 && !t.getCapabilities().multiHop) continue
          let r: { ok: boolean; error?: string; deferred?: boolean }
          try { r = await t.send(framed) } catch (err) { r = { ok: false, error: `transport crashed: ${(err as Error).message}` } } // a throwing driver is a failed attempt, never a lost message
          if (r.ok) sentOn.push(t.id); else { lastErr = r.error ?? 'send failed'; if (r.deferred) deferred = true }
        }
        if (sentOn.length) {
          await Q.markSent(item, now)
          // "Transmitting" is only claimed when a PHYSICAL radio/bridge accepted the frame, never for the same-device dev channel.
          const physical = sentOn.filter((id) => this.transports.get(id)?.getCapabilities().physicalRadio)
          if (item.kind === 'ORIGIN' && physical.length) this.fire({ type: 'transmitting', messageId: item.messageId, emergencyId: item.envelope.emergencyId, messageType: item.envelope.messageType, via: physical })
        } else {
          await Q.markFailedAttempt(item, lastErr || 'transmission failed', !deferred, now)
          if (!deferred) this.fire({ type: 'failed', messageId: item.messageId, emergencyId: item.envelope.emergencyId, messageType: item.envelope.messageType, error: lastErr })
        }
      }
    } finally { await this.refresh() }
  }
  private ingress = new Map<string, TransportId>()
  /** When we last ACKed a message id. Redundant copies that arrive over other paths within the retry interval are NOT re-ACKed. */
  private seenRt = new Map<string, number>()
  private ackedAt = new Map<string, { at: number; rt: number }>()

  private lastHelloAt = 0
  /** Changes on every start: a peer whose boot id changed has restarted and lost whatever it had in flight. */
  private readonly bootId = Math.random().toString(36).slice(2)
  async sendHello() {
    if (!this.connected().length) return
    this.lastHelloAt = Date.now()
    const pos = this.opts.position?.()
    const m = this.create({ messageType: 'HELLO', emergencyId: 'hello', destinationNodeId: BROADCAST_ID, severity: 'LOW', ttl: 1, latitude: pos?.lat, longitude: pos?.lng,
      payload: { nodeType: this.opts.nodeType, name: this.opts.name, transports: [...this.transports.keys()], capabilities: ['sos', 'relay', 'ack'], kv: (await activeVersion()) ?? undefined, crl: (await getTrust())?.crl.v, aliases: this.opts.aliases?.(), boot: this.bootId } })
    const framed = encodeMessage(await seal(m, await getActiveKeys()))
    await Promise.all(this.connected().filter((t) => !t.getCapabilities().carries || t.getCapabilities().carries!.includes('HELLO')).map((t) => t.send(framed)))
  }

  /** Full inbound pipeline: reassemble -> parse -> authenticate -> route -> deliver/forward. */
  onFrame(via: TransportId, data: Uint8Array, rssi?: number): Promise<FrameOutcome> {
    // Strictly serialised: concurrent frames (e.g. the same packet heard on two transports) can never race the
    // dedup check, the queue, or the status handlers.
    const run = this.inbox.then(() => this.processFrame(via, data, rssi))
    this.inbox = run.catch(() => undefined)
    return run.catch((): FrameOutcome => ({ result: 'rejected', reason: 'processing failed' }))
  }
  private async processFrame(via: TransportId, data: Uint8Array, rssi?: number): Promise<FrameOutcome> {
    const refused = (reason: string): FrameOutcome => ({ result: 'rejected', reason })
    let env: WireMessage
    try {
      const whole = (this.reasm.get(via) ?? new Reassembler()).push(data, via)
      if (!whole) return { result: 'incomplete' }
      env = decodeMessage(whole)
    } catch (e) { if (e instanceof ProtocolError) { this.dropped++; await this.refresh() } return refused('unreadable packet') }
    if (isSimulatedId(env.emergencyId)) { this.dropped++; await audit('comm.drop.simulated', { detail: env.messageId }); await this.refresh(); return refused('simulated packet') }
    // 1. network-key membership: pick the key VERSION the sender used (absent = legacy v1); retired/revoked/unknown versions are refused
    await retireExpired()
    const keyVersion = env.kv ?? 1
    const keys = env.mac === 'UNSIGNED' ? null : await getKeysForVersion(keyVersion)
    if (env.mac !== 'UNSIGNED' && !keys) { this.dropped++; this.keyDrops++; await audit('comm.drop.keyversion', { detail: `${env.messageType} from ${env.sourceNodeId} sealed with key v${keyVersion}: not held / retired — re-provision` }); await this.refresh(); return refused('sealed with a network key this device does not hold') }
    const v = await verify(env, keys)
    if (v === 'INVALID' || (v === 'UNSIGNED' && env.messageType !== 'SOS')) {
      this.dropped++; await audit('comm.drop.auth', { detail: `${env.messageType} from ${env.sourceNodeId} (${v})` }); await this.refresh(); return refused(v === 'UNSIGNED' ? 'unsigned packet' : 'failed the integrity check (altered or wrong key)')
    }
    // 2. revoked senders and 3. sender authentication (certificate + signature) against the pinned authority
    if (await isRevoked(env.sourceNodeId)) {
      this.dropped++; await audit('comm.drop.revoked', { detail: `${env.messageType} from revoked ${env.sourceNodeId}` })
      await this.notifyRevoked(env.sourceNodeId, env.kv ?? 1) // the authority tells a returning revoked device (once per 5 min) so it stops believing it is trusted
      await this.refresh(); return refused('sender is revoked')
    }
    const senderAuth = await authenticateSender(env, canonicalBytes(env))
    const pinned = this.pinned || !!(await getTrust())
    const openSos = !!this.opts.allowUnverifiedSos && env.messageType === 'SOS' && v === 'UNSIGNED' && !env.sig && !env.cert && !env.enc && env.kv === undefined
    if (openSos && await getDb().devices.get(env.sourceNodeId)) { // a provisioned device always signs: this is someone using its name
      this.dropped++; await audit('comm.drop.unsigned', { detail: `SOS from ${env.sourceNodeId}: unsigned, but that device is provisioned` }); await this.refresh(); return refused('unsigned packet using a provisioned device’s identity')
    }
    if (this.opts.requireSignature && !openSos && env.messageType !== 'HELLO' && (v !== 'VERIFIED' || senderAuth.state !== 'VALID')) {
      const why = !pinned ? 'this device is not provisioned, so no sender can be checked' : senderAuth.state === 'INVALID' ? senderAuth.reason : v !== 'VERIFIED' ? 'unsigned packet' : 'no signature from a provisioned device'
      this.dropped++; await audit('comm.drop.unsigned', { detail: `${env.messageType} from ${env.sourceNodeId}: ${why}` }); await this.refresh(); return refused(why)
    }
    if (!senderAllowed(env.messageType, senderAuth, pinned)) {
      const why = senderAuth.state === 'INVALID' ? senderAuth.reason : 'not authorised for this message type'
      this.dropped++; await audit('comm.drop.sender', { detail: `${env.messageType} from ${env.sourceNodeId}: ${why}` }); await this.refresh(); return refused(why)
    }
    const prevRt = this.seenRt.get(env.messageId); const isRetry = prevRt !== undefined && (env.rt ?? 0) > prevRt
    const decision = await route(env, this.identity(), this.dedup, Date.now(), this.routes, { deferMark: true, allowDuplicate: isRetry })
    if (decision.action === 'DROP') return decision.reason === 'DUPLICATE' || decision.reason === 'LOOP' ? { result: 'duplicate' } : refused(decision.reason.toLowerCase().replace(/_/g, ' '))
    // exactly-once processing: the id is recorded as seen only AFTER we finished (see `finally`); a crash/unload mid-way leaves it unseen so the sender's retry is processed, not just re-ACKed
    let commit = true; let handlerFailed = false
    try {
    await this.observe(env, via, rssi, senderAuth)
    this.lastSync = Date.now(); void setSetting('comm.lastSync', this.lastSync)
    if (decision.action === 'FORWARD') {
      await this.storeIncoming(env, 'RELAY', via)
      this.ingress.set(decision.forward.messageId, via)
      const held = await getDb().messageQueue.get(decision.forward.messageId)
      if (held && isRetry) await getDb().messageQueue.update(held.messageId, { state: 'PENDING', nextAttemptAt: Date.now(), attempts: 0, envelope: decision.forward }) // origin retried: pass it on again now
      else await Q.enqueue(decision.forward, 'RELAY') // store-and-forward: stays queued until a neighbour is reachable AND the ACK is seen
      if (env.messageType === 'ACK') { // relays are provisioned members: read the ACK to release the held copy of the acknowledged message
        try { const a = await open(env, keys); const id = (a.payload as { ackedMessageId?: string }).ackedMessageId; if (id) await Q.markAcked(id) } catch { /* cannot read: keep retrying until limit */ }
      }
      if (env.messageType === 'SOS' && !openSos) await this.send(buildRelayNotice(env, this.opts.nodeId)).catch(() => undefined)
      await this.refresh(); void this.flush(); return { result: 'relayed' }
    }
    // DELIVER
    let plain: WireMessage
    try {
      plain = await open(env, keys)
      const schema = PAYLOAD_SCHEMAS[plain.messageType]
      const parsed = schema.safeParse(plain.payload)
      if (!parsed.success) throw new Error('payload schema')
      plain = { ...plain, payload: parsed.data as Record<string, unknown> }
    } catch { this.dropped++; await audit('comm.drop.payload', { detail: `${env.messageType} from ${env.sourceNodeId}` }); await this.refresh(); return refused('contents are not valid') }

    if (plain.messageType === 'HELLO') {
      const p = plain.payload as { nodeType: NodeType; name: string; transports: string[]; capabilities: string[]; kv?: number; crl?: number }
      const known = this.registry.get(plain.sourceNodeId); const claimsPriv = p.nodeType !== 'CITIZEN'
      // an unauthenticated HELLO may not claim a privileged role once an authority is pinned (roles come from certificates)
      const type: NodeType = this.pinned && claimsPriv && known?.type !== p.nodeType ? 'UNKNOWN' : p.nodeType
      await this.syncLaggard(plain.sourceNodeId, p.kv, p.crl)
      const boot = (plain.payload as { boot?: string }).boot
      const restarted = !!boot && !!known?.boot && boot !== known.boot
      const appeared = !known || known.state !== 'ONLINE' || restarted // new, returning, or restarted neighbour
      await this.registry.touch({ boot, aliases: (plain.payload as { aliases?: string[] }).aliases, id: plain.sourceNodeId, type, name: p.name, transports: p.transports, capabilities: p.capabilities, rssi, hops: plain.route.length - 1, lat: plain.latitude || undefined, lng: plain.longitude || undefined })
      if (appeared) { // a neighbour (re)appeared: answer so it learns about us, and push everything we were holding for it right away
        if (Date.now() - this.lastHelloAt > 5000) void this.sendHello()
        await this.expedite(restarted ? 0 : 3000) // a RESTARTED peer lost whatever was in flight: resend at once; a merely new/returning one: skip items sent a moment ago
      }
      await this.refresh(); return { result: 'delivered' }
    }
    if (!decision.duplicate) await this.storeIncoming(plain, 'IN', via)
    // ANY authenticated traffic reveals the sender's key version: the authority pushes the update to lagging devices (works multi-hop)
    if (env.kv !== undefined && !decision.duplicate && plain.messageType !== 'KEY_UPDATE') await this.syncLaggard(plain.sourceNodeId, env.kv, undefined)
    if (plain.messageType === 'KEY_UPDATE' && !decision.duplicate) {
      try { await applyKeyUpdate(plain.payload as never); this.keyDrops = 0 } catch (e) { await audit('key.update.rejected', { detail: (e as Error).message }) }
      await this.refresh(); return { result: 'delivered' }
    }
    if (plain.messageType === 'REVOCATION' && !decision.duplicate) {
      await applyCrl((plain.payload as { crl: never }).crl); await this.refresh()
      if (decision.forward) { await Q.enqueue(decision.forward, 'RELAY'); void this.flush() }
      return { result: 'delivered' }
    }
    if (plain.messageType === 'ACK') {
      const p = plain.payload as { ackedMessageId: string; stage: AckStage }
      const db = getDb()
      const original = await db.messages.get(p.ackedMessageId)
      const ackerRole = senderAuth.state === 'VALID' ? senderAuth.role : this.registry.get(plain.sourceNodeId)?.type // certified role wins over self-declared HELLO type
      if (!original || !ackAllowed(original, plain, ackerRole)) {
        this.dropped++; await audit('comm.drop.ack', { detail: `ack for ${p.ackedMessageId} from ${plain.sourceNodeId} rejected` }); await this.refresh(); return refused('acknowledgement does not match anything this device sent')
      }
      await db.acknowledgements.put({ id: plain.messageId, messageId: p.ackedMessageId, emergencyId: plain.emergencyId, fromNodeId: plain.sourceNodeId, stage: p.stage, receivedAt: nowIso() })
      await Q.markAcked(p.ackedMessageId)
      if (original.envelope.nh) this.routes.confirm(original.destinationNodeId, original.envelope.nh) // the hinted hop demonstrably works
      await db.messages.update(p.ackedMessageId, { 'envelope.acknowledged': true } as never)
    }
    if (!decision.duplicate) {
      const meta: InboundMeta = { transport: via, verified: v === 'VERIFIED', senderAuth, keyVersion, duplicate: false, rssi, hops: plain.route.length, route: plain.route }
      for (const h of this.handlers) { try { await h(plain, meta) } catch (e) { handlerFailed = true; commit = false; await audit('comm.handler.error', { detail: String(e) }) } }
    }
    // A re-ACK for a retransmission floods (undirected): the previous directed ACK evidently did not arrive.
    const lastAck = this.ackedAt.get(plain.messageId); const rt = env.rt ?? 0
    // re-ACK immediately for a genuine retransmission (higher retry counter than we already answered); redundant path copies stay quiet
    if (decision.needsAck && !openSos && !handlerFailed && (!decision.duplicate || !lastAck || rt > lastAck.rt || Date.now() - lastAck.at > 30_000)) {
      this.ackedAt.set(plain.messageId, { at: Date.now(), rt: Math.max(rt, lastAck?.rt ?? 0) }); if (this.ackedAt.size > 2000) this.ackedAt.delete(this.ackedAt.keys().next().value!)
      await this.send(buildAck(plain, this.opts.nodeId, 'RECEIVED', !decision.duplicate)).catch(() => undefined)
    }
    if (decision.forward) { await Q.enqueue(decision.forward, 'RELAY'); void this.flush() }
    await this.refresh()
    return handlerFailed ? refused('could not be applied; it will be retried') : { result: decision.duplicate ? 'duplicate' : 'delivered' }
    } finally { if (commit) { await this.dedup.add(env.messageId); this.seenRt.set(env.messageId, Math.max(env.rt ?? 0, prevRt ?? 0)); if (this.seenRt.size > 4000) this.seenRt.delete(this.seenRt.keys().next().value!) } }
  }

  /** Learn about nodes from ANY authenticated traffic (not just HELLO): the sender and every hop in the route history. */
  private async observe(m: WireMessage, via: TransportId, rssi?: number, auth?: SenderAuth) {
    // destination-aware learning: traffic from a command node teaches the route to 'command-center'; from a team, to its team: alias
    const lastHop = m.route[m.route.length - 1]
    if (lastHop && lastHop !== this.opts.nodeId) {
      const src = this.registry.get(m.sourceNodeId)
      if (src?.type === 'COMMAND_CENTER' || (auth?.state === 'VALID' && auth.role === 'COMMAND_CENTER')) this.routes.learn('command-center', lastHop, m.route.length)
      for (const a of src?.aliases ?? []) this.routes.learn(a, lastHop, m.route.length)
    }
    if (auth?.state === 'VALID') await this.registry.touch({ id: auth.nodeId, type: auth.role, name: this.registry.get(auth.nodeId)?.name ?? auth.nodeId, transports: [via], capabilities: [], hops: m.route.length - (m.route.indexOf(auth.nodeId) < 0 ? 0 : m.route.indexOf(auth.nodeId)) })
    const last = m.route.length - 1
    for (let i = 0; i < m.route.length; i++) {
      const id = m.route[i]; if (id === this.opts.nodeId) continue
      const known = this.registry.get(id)
      if (!known) await this.registry.touch({ id, type: i === 0 && m.messageType === 'SOS' ? 'CITIZEN' : 'UNKNOWN', name: id, transports: [via], capabilities: [], hops: last - i + 1, ...(i === last ? { rssi } : {}) })
      else if (i === last || i === 0) await this.registry.touch({ ...known, transports: [via], hops: last - i + 1, ...(i === last ? { rssi } : {}) })
    }
  }
  /** Any certified node that holds the signed CRL: a revoked device is talking — hand it the CRL, sealed with the key version IT still holds (if still acceptable). Never a key update. */
  private async notifyRevoked(nodeId: string, kv: number) {
    const last = this.lagNotified.get(`rev:${nodeId}`) ?? 0; if (Date.now() - last < 300_000) return
    const trust = await getTrust(); if (!trust || !(await getKeysForVersion(kv))) return
    this.lagNotified.set(`rev:${nodeId}`, Date.now())
    await this.send(this.create({ messageType: 'REVOCATION', emergencyId: `crl-${trust.crl.v}`, destinationNodeId: nodeId, severity: 'CRITICAL', payload: { crl: trust.crl } }), { keyVersion: kv })
  }
  /** Make everything waiting for a retry due now (new neighbour in range) and send it. */
  async expedite(minAgeMs = 0) {
    const now = Date.now(); const db = getDb()
    // skip items sent a moment ago (their ACK is probably still in flight): resending would only provoke redundant re-ACKs
    await db.messageQueue.where('state').anyOf(['PENDING', 'AWAITING_ACK']).modify((q) => { if (!q.lastAttemptAt || now - q.lastAttemptAt >= minAgeMs) q.nextAttemptAt = Math.min(q.nextAttemptAt, now) })
    void this.flush(now)
  }
  /** Authority only: a peer reports an older key/CRL version in its HELLO → send the update (rate-limited, 5 min per peer). */
  private async syncLaggard(nodeId: string, kv?: number, crl?: number) {
    if (!(await getAuthority())) return
    const last = this.lagNotified.get(nodeId) ?? 0; if (Date.now() - last < 300_000) return
    const dev = await getDb().devices.get(nodeId); if (!dev || dev.revoked) return
    const cur = await activeVersion(); const trust = await getTrust(); let did = false
    if (cur && kv !== undefined && kv < cur) { await this.send(this.create({ messageType: 'KEY_UPDATE', emergencyId: `key-${cur}`, destinationNodeId: nodeId, severity: 'HIGH', payload: await buildKeyUpdate(dev, cur) as never }), { keyVersion: kv }); did = true }
    if (trust && crl !== undefined && crl < trust.crl.v) { await this.send(this.create({ messageType: 'REVOCATION', emergencyId: `crl-${trust.crl.v}`, destinationNodeId: nodeId, severity: 'CRITICAL', payload: { crl: trust.crl } })); did = true }
    if (did) this.lagNotified.set(nodeId, Date.now())
  }
  private async storeIncoming(m: WireMessage, dir: 'IN' | 'RELAY', via: TransportId) {
    await getDb().messages.put({ messageId: m.messageId, emergencyId: m.emergencyId, direction: dir, messageType: m.messageType, severity: m.severity as Severity, sourceNodeId: m.sourceNodeId, destinationNodeId: m.destinationNodeId, envelope: m, receivedAt: nowIso(), route: m.route, viaTransport: via })
  }
  /** Operator-confirmed acknowledgement (stage ACKNOWLEDGED), distinct from automatic receipt. */
  async sendOperatorAck(original: WireMessage) { return this.send(buildAck(original, this.opts.nodeId, 'ACKNOWLEDGED')) }
}
