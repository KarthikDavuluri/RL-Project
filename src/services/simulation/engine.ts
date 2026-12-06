/**
 * Disaster simulation. Runs entirely in memory with its own virtual nodes, queues and counters.
 * It imports the real routing logic (MeshRouter.route) but NEVER touches IndexedDB or the real CommunicationManager,
 * so simulated data cannot contaminate operational records. Output is always labelled SIMULATION.
 */
import { route, type DropReason, type RouterIdentity } from '@/communication/MeshRouter'
import { MemoryDedup } from '@/communication/MessageDeduplication'
import { COMMAND_CENTER_ID, INITIAL_TTL, PROTOCOL_VERSION, type WireMessage } from '@/communication/schema'
import type { NodeType, Severity } from '@/types'
import { buildAck } from '@/communication/MessageAcknowledgement'

export interface SimNode { id: string; type: NodeType; x: number; y: number; up: boolean; dedup: MemoryDedup; lat: number; lng: number }
export interface SimLink { a: string; b: string; kind: 'BLUETOOTH' | 'LORA'; up: boolean }
export interface SimStats { generated: number; relayed: number; received: number; dropped: number; acknowledged: number; droppedBy: Partial<Record<DropReason | 'NODE_DOWN' | 'NO_LINK', number>> }
export interface SimMessageResult { messageId: string; from: string; delivered: boolean; acked: boolean; hops: number; path: string[]; deliveryMs: number | null; ttlLeft: number; dropReason?: string; /** every link a copy of the message crossed while flooding */ trace?: [string, string][] }
export interface SimSnapshot { nodes: SimNode[]; links: SimLink[]; stats: SimStats; results: SimMessageResult[]; ttl: number; log: string[] }

let seq = 0
const mkMsg = (src: SimNode, sev: Severity, ttl: number): WireMessage => ({
  v: PROTOCOL_VERSION, messageId: `sim-${Date.now().toString(36)}-${seq++}`, emergencyId: `SIM-${seq}`, sourceNodeId: src.id, destinationNodeId: COMMAND_CENTER_ID, messageType: 'SOS',
  timestamp: new Date().toISOString(), latitude: src.lat, longitude: src.lng, severity: sev, payload: { simulated: true }, ttl, hopCount: 0, acknowledged: false, route: [src.id], mac: 'SIM',
})

export class Simulation {
  nodes = new Map<string, SimNode>(); links: SimLink[] = []
  ttl = INITIAL_TTL
  stats: SimStats = { generated: 0, relayed: 0, received: 0, dropped: 0, acknowledged: 0, droppedBy: {} }
  results: SimMessageResult[] = []; log: string[] = []
  /** Random link loss probability 0..1 (radio is lossy). Deterministic if rng supplied. */
  lossRate = 0
  constructor(private rng: () => number = Math.random) {}

  addNode(id: string, type: NodeType, x: number, y: number, lat = 17.385 + y * 1e-4, lng = 78.4867 + x * 1e-4) { this.nodes.set(id, { id, type, x, y, up: true, dedup: new MemoryDedup(), lat, lng }) }
  link(a: string, b: string, kind: SimLink['kind'] = 'LORA') { this.links.push({ a, b, kind, up: true }) }
  /** A default topology: 3 citizens - 3 relays - 1 command, plus 1 rescue team. */
  static demo(rng?: () => number): Simulation {
    const s = new Simulation(rng)
    s.addNode('citizen-1', 'CITIZEN', 0, 0); s.addNode('citizen-2', 'CITIZEN', 0, 80); s.addNode('citizen-3', 'CITIZEN', 0, 160)
    s.addNode('relay-1', 'RELAY', 150, 40); s.addNode('relay-2', 'RELAY', 300, 80); s.addNode('relay-3', 'RELAY', 450, 40)
    s.addNode('command-1', 'COMMAND_CENTER', 600, 80); s.addNode('rescue-1', 'RESCUE_TEAM', 450, 160)
    s.link('citizen-1', 'relay-1', 'BLUETOOTH'); s.link('citizen-2', 'relay-1', 'BLUETOOTH'); s.link('citizen-3', 'relay-2', 'LORA')
    s.link('relay-1', 'relay-2'); s.link('relay-2', 'relay-3'); s.link('relay-3', 'command-1'); s.link('relay-2', 'rescue-1')
    return s
  }
  /**
   * A city-scale mesh for the simulator page: 6 citizens, 7 relays with redundant cross-links, 3 rescue teams and a command center.
   * Every citizen is within the default TTL of the command center, but no single relay is a single point of failure for all of them.
   * (`demo()` stays the small fixed topology the regression tests rely on.)
   */
  static city(rng?: () => number): Simulation {
    const s = new Simulation(rng)
    const N: [string, NodeType, number, number][] = [
      ['citizen-1', 'CITIZEN', 80, 110], ['citizen-2', 'CITIZEN', 60, 300], ['citizen-3', 'CITIZEN', 100, 490], ['citizen-4', 'CITIZEN', 300, 560], ['citizen-5', 'CITIZEN', 330, 40], ['citizen-6', 'CITIZEN', 520, 570],
      ['relay-1', 'RELAY', 230, 190], ['relay-2', 'RELAY', 240, 390], ['relay-3', 'RELAY', 440, 110], ['relay-4', 'RELAY', 450, 300], ['relay-5', 'RELAY', 450, 470], ['relay-6', 'RELAY', 650, 200], ['relay-7', 'RELAY', 660, 410],
      ['rescue-1', 'RESCUE_TEAM', 800, 90], ['rescue-2', 'RESCUE_TEAM', 820, 510], ['rescue-3', 'RESCUE_TEAM', 740, 300], ['command-1', 'COMMAND_CENTER', 900, 300],
    ]
    for (const [id, t, x, y] of N) s.addNode(id, t, x, y)
    const L: [string, string, SimLink['kind']][] = [
      ['citizen-1', 'relay-1', 'BLUETOOTH'], ['citizen-2', 'relay-1', 'BLUETOOTH'], ['citizen-2', 'relay-2', 'BLUETOOTH'], ['citizen-3', 'relay-2', 'BLUETOOTH'], ['citizen-4', 'relay-2', 'BLUETOOTH'], ['citizen-4', 'relay-5', 'LORA'],
      ['citizen-3', 'citizen-4', 'BLUETOOTH'], ['citizen-4', 'citizen-6', 'BLUETOOTH'], ['citizen-1', 'citizen-5', 'LORA'],
      ['citizen-5', 'relay-3', 'BLUETOOTH'], ['citizen-5', 'relay-1', 'LORA'], ['citizen-6', 'relay-5', 'BLUETOOTH'],
      ['relay-1', 'relay-3', 'LORA'], ['relay-1', 'relay-2', 'LORA'], ['relay-1', 'relay-4', 'LORA'], ['relay-2', 'relay-4', 'LORA'], ['relay-2', 'relay-5', 'LORA'], ['relay-3', 'relay-4', 'LORA'], ['relay-3', 'relay-6', 'LORA'],
      ['relay-4', 'relay-6', 'LORA'], ['relay-4', 'relay-7', 'LORA'], ['relay-5', 'relay-7', 'LORA'], ['relay-6', 'command-1', 'LORA'], ['relay-7', 'command-1', 'LORA'],
      ['relay-6', 'rescue-1', 'LORA'], ['relay-7', 'rescue-2', 'LORA'], ['rescue-3', 'relay-6', 'LORA'], ['rescue-3', 'relay-7', 'LORA'], ['rescue-3', 'command-1', 'LORA'],
    ]
    for (const [a, b, k] of L) s.link(a, b, k)
    return s
  }
  private neighbours(id: string) {
    return this.links.filter((l) => l.up && (l.a === id || l.b === id)).map((l) => (l.a === id ? l.b : l.a)).filter((n) => this.nodes.get(n)?.up)
  }
  setNodeUp(id: string, up: boolean) { const n = this.nodes.get(id); if (n) { n.up = up; this.note(`${id} ${up ? 'restored' : 'FAILED'}`) } }
  setLinkUp(a: string, b: string, up: boolean) { this.links.filter((l) => (l.a === a && l.b === b) || (l.a === b && l.b === a)).forEach((l) => (l.up = up)); this.note(`link ${a}↔${b} ${up ? 'restored' : 'DOWN'}`) }
  disconnectKind(kind: SimLink['kind'], up = false) { this.links.filter((l) => l.kind === kind).forEach((l) => (l.up = up)); this.note(`all ${kind} links ${up ? 'restored' : 'DOWN'}`) }
  /** Partition: cut every link that crosses between the given group and the rest. */
  partition(group: string[], up = false) {
    const g = new Set(group)
    this.links.filter((l) => g.has(l.a) !== g.has(l.b)).forEach((l) => (l.up = up)); this.note(`network partition ${up ? 'healed' : 'created'} around [${group.join(', ')}]`)
  }
  private note(s: string) { this.log.push(s); if (this.log.length > 200) this.log.shift() }
  private drop(r: DropReason | 'NODE_DOWN' | 'NO_LINK') { this.stats.dropped++; this.stats.droppedBy[r] = (this.stats.droppedBy[r] ?? 0) + 1 }

  /** Send an SOS from a node and flood it to completion (synchronous BFS, one "tick" per hop). */
  async sendSOS(fromId: string, severity: Severity = 'CRITICAL'): Promise<SimMessageResult> {
    const src = this.nodes.get(fromId); if (!src) throw new Error('unknown node')
    const t0 = performance.now()
    const msg = mkMsg(src, severity, this.ttl); this.stats.generated++
    await src.dedup.add(msg.messageId)
    const result: SimMessageResult = { messageId: msg.messageId, from: fromId, delivered: false, acked: false, hops: 0, path: [fromId], deliveryMs: null, ttlLeft: msg.ttl, trace: [] }
    if (!src.up) { this.drop('NODE_DOWN'); result.dropReason = 'NODE_DOWN'; this.results.push(result); return result }
    const delivery = await this.flood(msg, src.id, result)
    if (delivery) {
      result.delivered = true; result.deliveryMs = Math.round(performance.now() - t0 + result.hops * 40) // 40 ms nominal per hop
      // acknowledgement travels back as a real routed message
      const dest = this.nodes.get(delivery.dest)!
      const ack = buildAck(delivery.msg, dest.id); ack.mac = 'SIM' // built from the copy that actually arrived (its route history)
      const back: SimMessageResult = { ...result, path: [] }
      const got = await this.flood(ack, dest.id, back, true)
      if (got) { result.acked = true; this.stats.acknowledged++ }
    }
    this.results.push(result)
    return result
  }
  private async flood(msg: WireMessage, originId: string, result: SimMessageResult, isAck = false): Promise<{ dest: string; msg: WireMessage } | null> {
    let frontier: { at: string; m: WireMessage }[] = [{ at: originId, m: msg }]
    let delivered: { dest: string; msg: WireMessage } | null = null
    const seenAt = new Set<string>([originId])
    while (frontier.length) {
      const next: typeof frontier = []
      for (const { at, m } of frontier) {
        for (const nb of this.neighbours(at)) {
          if (m.route.includes(nb) && nb !== m.destinationNodeId) continue
          if (this.lossRate > 0 && this.rng() < this.lossRate) { this.drop('NO_LINK'); continue }
          const node = this.nodes.get(nb)!
          const me: RouterIdentity = { nodeId: nb, nodeType: node.type }
          const d = await route(m, me, node.dedup)
          if (d.action === 'DROP') { if (d.reason !== 'DUPLICATE' && d.reason !== 'LOOP') this.drop(d.reason); else if (d.reason === 'DUPLICATE') this.stats.droppedBy.DUPLICATE = (this.stats.droppedBy.DUPLICATE ?? 0) + 1; if (d.reason === 'TTL_EXHAUSTED') result.dropReason = 'TTL_EXHAUSTED'; continue }
          if (!isAck && (d.action === 'DELIVER' || d.action === 'FORWARD')) result.trace?.push([at, nb])
          if (d.action === 'DELIVER') {
            if (!d.duplicate) { if (!isAck) { this.stats.received++; delivered = { dest: nb, msg: m }; result.hops = m.route.length; result.path = [...m.route, nb]; result.ttlLeft = m.ttl } else { delivered = { dest: nb, msg: m } } }
            continue
          }
          this.stats.relayed++; seenAt.add(nb); next.push({ at: nb, m: d.forward })
        }
      }
      frontier = next
    }
    if (!delivered && !isAck) result.dropReason ??= 'UNREACHABLE'
    return delivered
  }
  /** Convenience: simulate command-center reception -> assignment -> completion lifecycle for demo narrative. */
  snapshot(): SimSnapshot { return { nodes: [...this.nodes.values()], links: this.links.map((l) => ({ ...l })), stats: { ...this.stats, droppedBy: { ...this.stats.droppedBy } }, results: [...this.results], ttl: this.ttl, log: [...this.log] } }
  reset() { this.stats = { generated: 0, relayed: 0, received: 0, dropped: 0, acknowledged: 0, droppedBy: {} }; this.results = []; this.log = []; this.nodes.forEach((n) => (n.dedup = new MemoryDedup(), n.up = true)); this.links.forEach((l) => (l.up = true)) }
}

export type SimLifecycle = 'RECEIVED' | 'TEAM_ASSIGNED' | 'COMPLETED'
/** Simulated command-center handling of delivered simulated SOS messages (lives only inside the sim). */
export class SimOperations {
  lifecycle = new Map<string, SimLifecycle>()
  constructor(private sim: Simulation) {}
  receiveAll() { for (const r of this.sim.results) if (r.delivered && !this.lifecycle.has(r.messageId)) this.lifecycle.set(r.messageId, 'RECEIVED') }
  assign(messageId: string) { if (this.lifecycle.get(messageId) === 'RECEIVED') this.lifecycle.set(messageId, 'TEAM_ASSIGNED') }
  complete(messageId: string) { if (this.lifecycle.get(messageId) === 'TEAM_ASSIGNED') this.lifecycle.set(messageId, 'COMPLETED') }
}
