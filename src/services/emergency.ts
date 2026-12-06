import { z } from 'zod'
import { getDb, safely, StorageError } from '@/database/db'
import { assertCan } from '@/security/authz'
import { audit } from '@/database/audit'
import { emergencyId as newEmergencyId, nowIso } from '@/utils/id'
import { prioritize } from './prioritization'
import { STATUS_ORDER, type Emergency, type EmergencyStatus, type Severity, effectiveSeverity } from '@/types'
import { COMMAND_CENTER_ID } from '@/communication/schema'
import type { CommunicationManager } from '@/communication/CommunicationManager'

export const sosInputSchema = z.object({
  /** Optional pre-allocated id (the form shows it to the citizen before sending). */
  id: z.string().regex(/^EMG-[A-Z0-9-]{6,40}$/).optional(),
  citizenId: z.string().min(1),
  name: z.string().trim().min(1, 'Name is required').max(120),
  category: z.enum(['MEDICAL', 'FIRE', 'FLOOD', 'EARTHQUAKE', 'BUILDING_COLLAPSE', 'TRAPPED_PERSON', 'FOOD_WATER', 'OTHER']),
  peopleAffected: z.number().int().min(1).max(10000),
  lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180),
  accuracy: z.number().min(0).optional(),
  locationSource: z.enum(['GPS', 'MANUAL']), locationCapturedAt: z.string().optional(),
  injuryLevel: z.enum(['NONE', 'MINOR', 'SERIOUS', 'LIFE_THREATENING']),
  injuryInfo: z.string().trim().max(500).default(''),
  selfSeverity: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']),
  description: z.string().trim().max(1000).default(''),
  battery: z.number().min(0).max(100).optional(),
  commPriority: z.enum(['NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
})
export type SosInput = z.input<typeof sosInputSchema>

const inflight = new Map<string, Promise<Emergency>>()
const DUP_WINDOW_MS = 15_000

/**
 * Citizen presses SOS. Order matters (spec §5): generate id -> save to IndexedDB -> enqueue -> attempt delivery.
 * The DB write happens first, so the alert is never lost even if communication fails.
 */
export async function createSOS(raw: SosInput, comm: CommunicationManager): Promise<Emergency> {
  await assertCan('sos.create')
  const input = sosInputSchema.parse(raw)
  const sig = [comm.nodeId, input.id ?? '', input.citizenId, input.category, input.lat.toFixed(5), input.lng.toFixed(5), input.peopleAffected].join('|')
  const running = inflight.get(sig); if (running) return running // double-tap guard
  const p = (async () => {
    const db = getDb()
    // Duplicate protection: an identical SOS from the same citizen in the last few seconds is the same SOS.
    const recent = await db.emergencies.where('citizenId').equals(input.citizenId).filter((e) => e.isOutgoing && Date.now() - Date.parse(e.createdAt) < DUP_WINDOW_MS && [e.citizenId, e.category, e.lat.toFixed(5), e.lng.toFixed(5), e.peopleAffected].join('|') === sig).first()
    if (recent) return recent
    const pr = prioritize(input)
    const now = nowIso()
    const e: Emergency = {
      id: input.id ?? newEmergencyId(), citizenId: input.citizenId, name: input.name, category: input.category, peopleAffected: input.peopleAffected,
      lat: input.lat, lng: input.lng, accuracy: input.accuracy, locationSource: input.locationSource, locationCapturedAt: input.locationCapturedAt ?? now,
      injuryLevel: input.injuryLevel, injuryInfo: input.injuryInfo, selfSeverity: input.selfSeverity,
      computedSeverity: pr.severity, priorityRules: pr.rules, description: input.description, battery: input.battery, commPriority: input.commPriority,
      status: 'CREATED', originNodeId: comm.nodeId, verified: true, createdAt: now, updatedAt: now, isOutgoing: true,
    }
    if (input.id && (await db.emergencies.get(input.id))) return (await db.emergencies.get(input.id))!
    await safely('saving the SOS', () => db.emergencies.add(e)) // 3. persisted immediately
    const msg = comm.create({
      messageType: 'SOS', emergencyId: e.id, destinationNodeId: COMMAND_CENTER_ID, severity: pr.severity, latitude: e.lat, longitude: e.lng,
      payload: { citizenId: e.citizenId, name: e.name, category: e.category, peopleAffected: e.peopleAffected, injuryLevel: e.injuryLevel, injuryInfo: e.injuryInfo, selfSeverity: e.selfSeverity, description: e.description, battery: e.battery, commPriority: e.commPriority, accuracy: e.accuracy, locationSource: e.locationSource, locationCapturedAt: e.locationCapturedAt },
    })
    try { await safely('queueing the SOS', () => comm.send(msg)) } catch (err) { // never lose it silently: the emergency row exists and recoverOrphanSOS() re-queues it
      await audit('sos.queue.failed', { target: e.id, detail: (err as Error).message })
      throw new StorageError(`Your SOS was saved on this device but could not be queued (${(err as Error).message}). It will be retried automatically.`, err)
    }
    await audit('sos.create', { actorId: input.citizenId, actorRole: 'CITIZEN', target: e.id })
    return (await db.emergencies.get(e.id))!
  })()
  inflight.set(sig, p)
  try { return await p } finally { setTimeout(() => inflight.delete(sig), 1000) }
}

/** Status only ever moves forward (an old ACK arriving late must not regress "Rescue Assigned"). */
export async function advanceStatus(id: string, status: EmergencyStatus): Promise<boolean> {
  const db = getDb()
  return db.transaction('rw', db.emergencies, async () => {
    const e = await db.emergencies.get(id)
    if (!e || STATUS_ORDER.indexOf(status) <= STATUS_ORDER.indexOf(e.status)) return false
    await db.emergencies.update(id, { status, updatedAt: nowIso(), ...(status === 'RESOLVED' ? { resolvedAt: nowIso() } : {}) })
    return true
  })
}

/** Deterministic conflict resolution when the same emergency arrives from several nodes / retransmissions. */
export function mergeEmergency(local: Emergency | undefined, incoming: Emergency): Emergency {
  if (!local) return incoming
  const inRank = STATUS_ORDER.indexOf(incoming.status), loRank = STATUS_ORDER.indexOf(local.status)
  const newer = Date.parse(incoming.updatedAt) >= Date.parse(local.updatedAt) ? incoming : local
  return {
    ...newer,
    // operator-controlled fields and furthest lifecycle state always survive
    status: inRank > loRank ? incoming.status : local.status,
    severityOverride: local.severityOverride ?? incoming.severityOverride,
    assignedTeamId: local.assignedTeamId ?? incoming.assignedTeamId,
    acknowledgedByOperator: local.acknowledgedByOperator || incoming.acknowledgedByOperator,
    isOutgoing: local.isOutgoing || incoming.isOutgoing,
    createdAt: local.createdAt < incoming.createdAt ? local.createdAt : incoming.createdAt,
  }
}
export async function upsertEmergency(incoming: Emergency) {
  const db = getDb()
  return db.transaction('rw', db.emergencies, async () => {
    const merged = mergeEmergency(await db.emergencies.get(incoming.id), incoming)
    await db.emergencies.put(merged)
    return merged
  })
}

/** Command-center actions ------------------------------------------------------------------ */
export async function overrideSeverity(id: string, sev: Severity | undefined, actorId: string, comm?: CommunicationManager) {
  await assertCan('emergency.override')
  const db = getDb()
  await db.emergencies.update(id, { severityOverride: sev, updatedAt: nowIso() })
  await audit('emergency.override', { actorId, actorRole: 'COMMAND_CENTER', target: id, detail: sev ?? 'cleared' })
  const e = await db.emergencies.get(id)
  if (e && comm && e.originNodeId !== comm.nodeId) await comm.send(comm.create({ messageType: 'STATUS_UPDATE', emergencyId: id, destinationNodeId: e.originNodeId, severity: effectiveSeverity(e), latitude: e.lat, longitude: e.lng, payload: { status: e.status, severity: effectiveSeverity(e) } }))
}
/** Operator verified the emergency: sends the ACKNOWLEDGED-stage ack to the citizen. */
export async function acknowledgeEmergency(id: string, actorId: string, comm: CommunicationManager) {
  await assertCan('emergency.override')
  const db = getDb()
  await db.emergencies.update(id, { acknowledgedByOperator: true, updatedAt: nowIso() })
  await advanceStatus(id, 'ACKNOWLEDGED')
  const stored = await db.messages.where('emergencyId').equals(id).filter((m) => m.messageType === 'SOS' && m.direction === 'IN').first()
  if (stored) await comm.sendOperatorAck(stored.envelope)
  await audit('emergency.acknowledge', { actorId, actorRole: 'COMMAND_CENTER', target: id })
}
export async function closeEmergency(id: string, actorId: string, comm: CommunicationManager) {
  await assertCan('emergency.close')
  const db = getDb()
  await advanceStatus(id, 'RESOLVED')
  const e = await db.emergencies.get(id)
  const a = await db.assignments.where('emergencyId').equals(id).toArray()
  for (const x of a) if (x.status !== 'COMPLETED' && x.status !== 'REJECTED') await db.assignments.update(x.id, { status: 'COMPLETED', updatedAt: nowIso() })
  if (e?.assignedTeamId) await db.rescueTeams.update(e.assignedTeamId, { availability: 'AVAILABLE', updatedAt: nowIso() })
  await audit('emergency.close', { actorId, actorRole: 'COMMAND_CENTER', target: id })
  if (e && e.originNodeId !== comm.nodeId) await comm.send(comm.create({ messageType: 'STATUS_UPDATE', emergencyId: id, destinationNodeId: e.originNodeId, severity: effectiveSeverity(e), latitude: e.lat, longitude: e.lng, payload: { status: 'RESOLVED' } }))
}
export async function sendInstruction(id: string, destinationNodeId: string, text: string, fromName: string, comm: CommunicationManager) {
  await assertCan('assignment.create')
  const e = await getDb().emergencies.get(id)
  if (!e) throw new Error('Unknown emergency')
  return comm.send(comm.create({ messageType: 'INSTRUCTION', emergencyId: id, destinationNodeId, severity: effectiveSeverity(e), latitude: e.lat, longitude: e.lng, payload: { text: z.string().min(1).max(1000).parse(text), fromName } }))
}

/**
 * Crash/restart safety net: an outgoing, not-yet-received emergency with NO live queue entry (app died between saving and queueing,
 * queue write failed, item expired/failed) gets a fresh SOS message queued. Returns how many were re-queued.
 */
export async function recoverOrphanSOS(comm: CommunicationManager): Promise<number> {
  const db = getDb(); let n = 0
  const pending = await db.emergencies.filter((x) => x.isOutgoing && STATUS_ORDER.indexOf(x.status) < STATUS_ORDER.indexOf('RECEIVED_BY_COMMAND')).toArray()
  for (const e of pending) {
    // Consistency repair: an ACK may have been persisted (queue item ACKED / acknowledgements row) while the page died before the
    // status was advanced. The persisted evidence wins: advance the status now (never invent evidence, never regress).
    const acks = await db.acknowledgements.where('emergencyId').equals(e.id).toArray()
    const sosItems = (await db.messageQueue.toArray()).filter((q) => q.envelope.emergencyId === e.id && q.envelope.messageType === 'SOS')
    if (acks.length || sosItems.some((q) => q.state === 'ACKED')) { await advanceStatus(e.id, acks.some((a) => a.stage === 'ACKNOWLEDGED') ? 'ACKNOWLEDGED' : 'RECEIVED_BY_COMMAND'); continue }
    const items = sosItems
    if (items.some((q) => ['PENDING', 'AWAITING_ACK', 'TRANSMITTING', 'ACKED'].includes(q.state))) continue
    const msg = comm.create({ messageType: 'SOS', emergencyId: e.id, destinationNodeId: COMMAND_CENTER_ID, severity: effectiveSeverity(e), latitude: e.lat, longitude: e.lng,
      payload: { citizenId: e.citizenId, name: e.name, category: e.category, peopleAffected: e.peopleAffected, injuryLevel: e.injuryLevel, injuryInfo: e.injuryInfo, selfSeverity: e.selfSeverity, description: e.description, battery: e.battery, commPriority: e.commPriority, accuracy: e.accuracy, locationSource: e.locationSource, locationCapturedAt: e.locationCapturedAt } })
    await comm.send(msg); await audit('sos.recovered', { target: e.id, detail: items.length ? `previous attempts ${items.map((i) => i.state).join(',')}` : 'no queue entry' }); n++
  }
  return n
}
