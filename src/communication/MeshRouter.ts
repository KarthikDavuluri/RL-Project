/**
 * Pure mesh routing decisions (no I/O) so the *same* logic is used by the real CommunicationManager and the simulator.
 *  - duplicate suppression (persistent in prod, in-memory in sim)
 *  - replay / expiry rejection
 *  - TTL: each forwarder decrements; a packet whose TTL would reach 0 is not forwarded
 *  - loop prevention: route history; nodes never process their own or already-visited packets
 */
import { BROADCAST_ID, COMMAND_CENTER_ID, type WireMessage } from './schema'
import { checkFreshness, markIfNew, type DedupStore } from './MessageDeduplication'
import type { NodeType } from '@/types'
import type { RouteTable } from './RouteTable'

export type DropReason = 'DUPLICATE' | 'EXPIRED' | 'FUTURE' | 'TTL_EXHAUSTED' | 'LOOP' | 'NOT_NEXT_HOP' | 'SIMULATED'
export type RouteDecision =
  | { action: 'DROP'; reason: DropReason }
  | { action: 'DELIVER'; duplicate: boolean; needsAck: boolean; forward?: WireMessage }
  | { action: 'FORWARD'; forward: WireMessage }

export interface RouterIdentity { nodeId: string; nodeType: NodeType; aliases?: string[] }
export const ACK_REQUIRED = new Set(['SOS', 'ASSIGNMENT', 'ASSIGNMENT_RESPONSE', 'RESCUE_UPDATE', 'INSTRUCTION', 'SOS_AUDIO'])

export function isForMe(m: WireMessage, me: RouterIdentity): boolean {
  const d = m.destinationNodeId
  return d === me.nodeId || d === BROADCAST_ID || (d === COMMAND_CENTER_ID && me.nodeType === 'COMMAND_CENTER') || !!me.aliases?.includes(d)
}

/** Build the next-hop copy: ttl-1, hopCount+1, me appended to routing history. */
export function prepareForward(m: WireMessage, me: RouterIdentity, nh?: string): WireMessage {
  const out: WireMessage = { ...m, ttl: m.ttl - 1, hopCount: m.hopCount + 1, route: [...m.route, me.nodeId] }
  if (nh) out.nh = nh; else delete out.nh
  return out
}
/** Simulated traffic must never enter the real network or database. */
/** CRITICAL SOS is never held back by routing state: it always floods (within TTL) so incomplete/stale tables cannot delay it. */
export const isCriticalSos = (m: Pick<WireMessage, 'messageType' | 'severity'>) => m.messageType === 'SOS' && m.severity === 'CRITICAL'
export const isSimulatedId = (emergencyId: string) => emergencyId.startsWith('SIM-')

/** `deferMark`: only CHECK the dedup store; the caller marks the id as seen AFTER the message was fully processed (a crash mid-processing must not turn the retransmission into a silently-ACKed "duplicate"). */
export async function route(m: WireMessage, me: RouterIdentity, dedup: DedupStore, now = Date.now(), routes?: RouteTable, opts: { deferMark?: boolean; allowDuplicate?: boolean } = {}): Promise<RouteDecision> {
  if (isSimulatedId(m.emergencyId) && m.mac !== 'SIM') return { action: 'DROP', reason: 'SIMULATED' }
  const fresh = checkFreshness(m.timestamp, now)
  if (fresh !== 'FRESH') return { action: 'DROP', reason: fresh === 'FUTURE' ? 'FUTURE' : 'EXPIRED' }
  if (m.sourceNodeId === me.nodeId || m.route.includes(me.nodeId)) return { action: 'DROP', reason: 'LOOP' }
  const mine = isForMe(m, me)
  // Directed forwarding: a hint naming another node means we are not meant to relay this copy. We deliberately do NOT
  // mark it seen, so a later un-hinted (flooded) retransmission is still forwarded normally.
  if (m.nh && m.nh !== me.nodeId && !mine && !isCriticalSos(m)) return { action: 'DROP', reason: 'NOT_NEXT_HOP' }
  const isNew = opts.deferMark ? !(await dedup.has(m.messageId)) : await markIfNew(dedup, m.messageId)
  const lastHop = m.route[m.route.length - 1]
  if (routes && lastHop && lastHop !== me.nodeId) routes.learn(m.sourceNodeId, lastHop, m.route.length, now)
  // `allowDuplicate`: the ORIGIN is retransmitting (higher transmission clock). A relay must pass it on again; only the destination re-ACKs.
  if (!isNew && !(opts.allowDuplicate && !mine)) {
    // A retransmission of something we already delivered: re-acknowledge (ACK may have been lost) but do not reprocess.
    return mine && ACK_REQUIRED.has(m.messageType) ? { action: 'DELIVER', duplicate: true, needsAck: true } : { action: 'DROP', reason: 'DUPLICATE' }
  }
  const canForward = m.ttl - 1 > 0
  if (mine) {
    // Broadcast traffic keeps flooding; unicast / command traffic terminates here.
    const forward = m.destinationNodeId === BROADCAST_ID && canForward ? prepareForward(m, me) : undefined
    return { action: 'DELIVER', duplicate: false, needsAck: ACK_REQUIRED.has(m.messageType), forward }
  }
  if (!canForward) return { action: 'DROP', reason: 'TTL_EXHAUSTED' }
  return { action: 'FORWARD', forward: prepareForward(m, me, isCriticalSos(m) ? undefined : routes?.nextHopFor(m.destinationNodeId, now)) }
}
