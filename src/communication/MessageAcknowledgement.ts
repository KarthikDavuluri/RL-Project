import { COMMAND_CENTER_ID, INITIAL_TTL, PROTOCOL_VERSION, type WireMessage } from './schema'
import { uid, nowIso } from '@/utils/id'

export type AckStage = 'RECEIVED' | 'ACKNOWLEDGED'

/** Build an ACK for `received`, addressed back to its source and sent with a fresh TTL. */
export function buildAck(received: WireMessage, myNodeId: string, stage: AckStage = 'RECEIVED', directed = true): WireMessage {
  // Directed hint: first hop back toward the source = the neighbour we heard it from (last entry of its route history).
  const nh = directed && received.route.length > 0 ? received.route[received.route.length - 1] : undefined
  return {
    v: PROTOCOL_VERSION, messageId: uid('ack'), emergencyId: received.emergencyId, sourceNodeId: myNodeId,
    destinationNodeId: received.sourceNodeId, messageType: 'ACK', timestamp: nowIso(),
    latitude: received.latitude, longitude: received.longitude, severity: received.severity,
    payload: { ackedMessageId: received.messageId, stage }, ttl: INITIAL_TTL, hopCount: 0, acknowledged: false, route: [myNodeId], mac: '', ...(nh ? { nh } : {}),
  }
}
/** Tell the origin that a relay node accepted its packet for forwarding (drives the "Relayed" status). */
export function buildRelayNotice(received: WireMessage, myNodeId: string): WireMessage {
  return {
    ...buildAck(received, myNodeId), messageId: uid('rly'), messageType: 'RELAY_NOTICE',
    payload: { relayedMessageId: received.messageId, byNodeId: myNodeId },
  }
}

/**
 * Binds an ACK to the message it claims to acknowledge. `original` is OUR stored outgoing message.
 * - emergency ids must match
 * - concrete destination  -> ACK must come from exactly that node
 * - 'command-center'      -> ACK must not come from a node known to be a non-command node
 * - 'team:<id>'           -> must not come from a node known to be a command node / citizen
 */
export function ackAllowed(original: { emergencyId: string; destinationNodeId: string; direction: string }, ack: Pick<WireMessage, 'emergencyId' | 'sourceNodeId'>, sourceType?: string): boolean {
  if (original.direction !== 'OUT' || original.emergencyId !== ack.emergencyId) return false
  const d = original.destinationNodeId
  if (d === COMMAND_CENTER_ID) return !sourceType || sourceType === 'COMMAND_CENTER' || sourceType === 'UNKNOWN'
  if (d.startsWith('team:')) return !sourceType || sourceType === 'RESCUE_TEAM' || sourceType === 'UNKNOWN'
  if (d === '*' || d.startsWith('citizen:')) return true
  return ack.sourceNodeId === d
}
