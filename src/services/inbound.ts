/** Applies authenticated, schema-validated inbound messages to local state. One handler for every role. */
import { getDb } from '@/database/db'
import { nowIso } from '@/utils/id'
import { advanceStatus, upsertEmergency } from './emergency'
import type { CommunicationManager, InboundMeta } from '@/communication/CommunicationManager'
import type { WireMessage } from '@/communication/schema'
import type { Emergency, EmergencyCategory, EmergencyStatus, Severity, AssignmentStatus, Availability, InjuryLevel, CommPriority } from '@/types'
import { prioritize } from './prioritization'
import { applyHazard, type HazardPayload } from './hazards'
import { applyShelterStatus, type ShelterReport } from './shelters'
import { receiveChunk, type AudioChunk } from './audio'
import type { AlertKind } from './alerts'

type P = Record<string, any>

/** `alert` marks news worth vibrating / notifying about, not just a toast. */
export function installInboundHandlers(comm: CommunicationManager, notify?: (title: string, body: string, alert?: AlertKind) => void) {
  const db = getDb()
  // Delivery status is driven ONLY by real events: enqueue -> QUEUED, medium accepted the frame -> TRANSMITTING.
  const offQueue = comm.onQueueEvent((e) => {
    if (e.messageType !== 'SOS') return
    if (e.type === 'queued') void advanceStatus(e.emergencyId, 'QUEUED')
    if (e.type === 'transmitting') void advanceStatus(e.emergencyId, 'TRANSMITTING')
  })
  const offMsg = comm.onMessage(async (m: WireMessage, meta: InboundMeta) => {
    const p = m.payload as P
    switch (m.messageType) {
      case 'SOS': {
        if (comm.identity().nodeType !== 'COMMAND_CENTER') return
        // an unverified packet must never rewrite a record that came from a verified device
        if (!meta.verified && (await db.emergencies.get(m.emergencyId))?.verified) return
        const now = nowIso()
        const pr = prioritize({ category: p.category, peopleAffected: p.peopleAffected, injuryLevel: p.injuryLevel, injuryInfo: p.injuryInfo, selfSeverity: p.selfSeverity, description: p.description })
        const e: Emergency = {
          id: m.emergencyId, citizenId: p.citizenId, name: p.name, category: p.category as EmergencyCategory, peopleAffected: p.peopleAffected,
          lat: m.latitude, lng: m.longitude, accuracy: p.accuracy, locationSource: p.locationSource, locationCapturedAt: p.locationCapturedAt,
          injuryLevel: p.injuryLevel as InjuryLevel, injuryInfo: p.injuryInfo, selfSeverity: p.selfSeverity as Severity,
          // Command center recomputes priority itself rather than trusting the sender's severity field.
          computedSeverity: pr.severity, priorityRules: pr.rules, description: p.description, battery: p.battery, commPriority: p.commPriority as CommPriority,
          status: 'RECEIVED_BY_COMMAND', originNodeId: m.sourceNodeId, verified: meta.verified, createdAt: m.timestamp, updatedAt: now, isOutgoing: false,
        }
        await upsertEmergency(e)
        notify?.(`New ${meta.verified ? '' : 'UNVERIFIED '}SOS (${pr.severity})`, `${p.name} — ${p.category}`, pr.severity === 'CRITICAL' || pr.severity === 'HIGH' ? 'sos' : undefined)
        break
      }
      case 'ACK': {
        const stage = p.stage as 'RECEIVED' | 'ACKNOWLEDGED'
        const e = await db.emergencies.get(m.emergencyId)
        if (e?.isOutgoing && e.originNodeId === comm.nodeId) {
          // only SOS acks drive the SOS delivery status
          const acked = await db.messages.get(p.ackedMessageId)
          if (acked?.messageType === 'SOS') await advanceStatus(m.emergencyId, stage === 'ACKNOWLEDGED' ? 'ACKNOWLEDGED' : 'RECEIVED_BY_COMMAND')
        }
        break
      }
      case 'RELAY_NOTICE': {
        const e = await db.emergencies.get(m.emergencyId)
        if (e?.isOutgoing) await advanceStatus(m.emergencyId, 'RELAYED')
        break
      }
      case 'STATUS_UPDATE': {
        const e = await db.emergencies.get(m.emergencyId)
        if (!e) break
        if (p.severity) await db.emergencies.update(e.id, { severityOverride: p.severity as Severity, updatedAt: nowIso() })
        if (p.assignedTeamId) await db.emergencies.update(e.id, { assignedTeamId: p.assignedTeamId })
        if (p.status && ['RESCUE_ASSIGNED', 'RESOLVED', 'ACKNOWLEDGED'].includes(p.status)) await advanceStatus(e.id, p.status as EmergencyStatus)
        break
      }
      case 'ASSIGNMENT': {
        const em = p.emergency as P
        const aliases = comm.identity().aliases
        if (!aliases.includes(`team:${p.teamId}`)) break
        await db.transaction('rw', [db.assignments, db.emergencies], async () => {
          if (!(await db.assignments.get(p.assignmentId))) await db.assignments.add({ id: p.assignmentId, emergencyId: m.emergencyId, teamId: p.teamId, status: 'RECEIVED', instructions: p.instructions, createdAt: m.timestamp, updatedAt: nowIso() })
          if (!(await db.emergencies.get(m.emergencyId))) {
            const pr = prioritize({ category: em.category, peopleAffected: em.peopleAffected, injuryLevel: 'NONE', injuryInfo: em.injuryInfo, selfSeverity: m.severity, description: em.description })
            await db.emergencies.add({ id: m.emergencyId, citizenId: em.citizenId ?? 'unknown', name: em.name, category: em.category, peopleAffected: em.peopleAffected, lat: m.latitude, lng: m.longitude, locationSource: 'GPS', locationCapturedAt: em.createdAt, injuryLevel: 'NONE', injuryInfo: em.injuryInfo, selfSeverity: m.severity, computedSeverity: m.severity, priorityRules: pr.rules, description: em.description, battery: em.battery, commPriority: 'NORMAL', status: 'RESCUE_ASSIGNED', assignedTeamId: p.teamId, originNodeId: em.originNodeId, verified: meta.verified && !em.unverified, createdAt: em.createdAt, updatedAt: nowIso(), isOutgoing: false })
          }
        })
        notify?.('New rescue assignment', `${em.name} — ${em.category}`, 'assignment')
        break
      }
      case 'ASSIGNMENT_RESPONSE': {
        if (comm.identity().nodeType !== 'COMMAND_CENTER') break
        const a = await db.assignments.get(p.assignmentId)
        const now = nowIso()
        if (!a) await db.assignments.add({ id: p.assignmentId, emergencyId: m.emergencyId, teamId: p.teamId, status: p.status as AssignmentStatus, rejectReason: p.reason, createdAt: m.timestamp, updatedAt: now })
        else if (a.status === 'RECEIVED') await db.assignments.update(p.assignmentId, { status: p.status as AssignmentStatus, rejectReason: p.reason, updatedAt: now }) // a late/reordered response must never roll a further-advanced assignment back
        if (p.status === 'REJECTED') {
          await db.emergencies.update(m.emergencyId, { assignedTeamId: undefined, updatedAt: now })
          await db.rescueTeams.update(p.teamId, { availability: 'AVAILABLE', updatedAt: now })
          notify?.('Assignment rejected', p.reason ?? '')
        }
        break
      }
      case 'RESCUE_UPDATE': {
        if (comm.identity().nodeType !== 'COMMAND_CENTER') break
        const now = nowIso()
        await db.transaction('rw', [db.rescueUpdates, db.assignments, db.rescueTeams], async () => {
          if (!(await db.rescueUpdates.get(p.updateId))) await db.rescueUpdates.add({ id: p.updateId, assignmentId: p.assignmentId, emergencyId: m.emergencyId, teamId: p.teamId, stage: p.stage as AssignmentStatus, note: p.note, rescued: p.rescued, injured: p.injured, medicalNeeds: p.medicalNeeds, resourcesNeeded: p.resourcesNeeded, completedAt: p.completedAt, createdAt: m.timestamp })
          const a = await db.assignments.get(p.assignmentId)
          const order = ['RECEIVED', 'ACCEPTED', 'EN_ROUTE', 'REACHED', 'IN_PROGRESS', 'VICTIM_RESCUED', 'COMPLETED']
          if (a && order.indexOf(p.stage) > order.indexOf(a.status)) await db.assignments.update(a.id, { status: p.stage as AssignmentStatus, updatedAt: now })
          if (p.stage === 'COMPLETED') await db.rescueTeams.update(p.teamId, { availability: 'AVAILABLE', updatedAt: now })
        })
        if (p.stage === 'COMPLETED') {
          await advanceStatus(m.emergencyId, 'RESOLVED')
          const e = await db.emergencies.get(m.emergencyId)
          if (e && e.originNodeId !== comm.nodeId) await comm.send(comm.create({ messageType: 'STATUS_UPDATE', emergencyId: e.id, destinationNodeId: e.originNodeId, severity: m.severity, latitude: e.lat, longitude: e.lng, payload: { status: 'RESOLVED' } }))
        }
        notify?.('Rescue update', `${p.stage} — ${m.emergencyId}`)
        break
      }
      case 'TEAM_STATUS': {
        if (comm.identity().nodeType !== 'COMMAND_CENTER') break
        const team = await db.rescueTeams.get(p.teamId)
        // check-in news is only applied if it is newer than what we have; a clock ahead of ours cannot postpone the alarm
        const checkIn = p.checkInAt && (!team?.checkInAt || p.checkInAt >= team.checkInAt) ? { checkInAt: p.checkInAt < nowIso() ? p.checkInAt as string : nowIso(), checkInEveryMin: p.checkInEveryMin ?? 0 } : {}
        await db.rescueTeams.update(p.teamId, { availability: p.availability as Availability, updatedAt: nowIso(), ...checkIn, ...(m.latitude || m.longitude ? { lat: m.latitude, lng: m.longitude, locationAt: m.timestamp } : {}) })
        break
      }
      case 'HAZARD': {
        const h = m.payload as HazardPayload
        if (await applyHazard(h)) notify?.(h.removed ? 'Hazard area cleared' : 'New hazard area', h.name, h.removed ? undefined : 'hazard')
        break
      }
      case 'SHELTER_STATUS': await applyShelterStatus(m.payload as ShelterReport); break
      case 'SOS_AUDIO':
        if (comm.identity().nodeType === 'COMMAND_CENTER') await receiveChunk(m.emergencyId, m.sourceNodeId, m.payload as AudioChunk)
        break
      case 'INSTRUCTION': notify?.('Instruction from command', String(p.text).slice(0, 80)); break
    }
  })
  return () => { offQueue(); offMsg() }
}