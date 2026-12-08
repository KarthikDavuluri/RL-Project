import { getDb } from '@/database/db'
import { audit } from '@/database/audit'
import { uid, nowIso } from '@/utils/id'
import { advanceStatus } from './emergency'
import { assertCan } from '@/security/authz'
import { effectiveSeverity, ASSIGNMENT_FLOW, type Assignment, type AssignmentStatus, type Availability, type RescueUpdate, type Emergency } from '@/types'
import type { CommunicationManager } from '@/communication/CommunicationManager'
import { COMMAND_CENTER_ID } from '@/communication/schema'

export const teamAddress = (teamId: string) => `team:${teamId}`

/** Command center assigns a team. DB changes are atomic; the ASSIGNMENT message is then queued for delivery. */
export async function assignTeam(emergencyId: string, teamId: string, instructions: string | undefined, actorId: string, comm: CommunicationManager): Promise<Assignment> {
  await assertCan('assignment.create')
  const db = getDb()
  let e!: Emergency
  const a = await db.transaction('rw', [db.emergencies, db.rescueTeams, db.assignments], async () => {
    const em = await db.emergencies.get(emergencyId); if (!em) throw new Error('Unknown emergency')
    const team = await db.rescueTeams.get(teamId); if (!team) throw new Error('Unknown team')
    if (team.availability === 'UNAVAILABLE') throw new Error('Team is unavailable')
    const open = await db.assignments.where('emergencyId').equals(emergencyId).filter((x) => x.teamId === teamId && x.status !== 'REJECTED' && x.status !== 'COMPLETED').first()
    if (open) return open // already assigned: idempotent
    const now = nowIso()
    const asg: Assignment = { id: uid('asg'), emergencyId, teamId, status: 'RECEIVED', instructions, assignedBy: actorId, createdAt: now, updatedAt: now }
    await db.assignments.add(asg)
    await db.emergencies.update(emergencyId, { assignedTeamId: teamId, updatedAt: now })
    await db.rescueTeams.update(teamId, { availability: 'BUSY', updatedAt: now })
    e = em
    return asg
  })
  if (!e) return a // idempotent path
  await advanceStatus(emergencyId, 'RESCUE_ASSIGNED')
  const team = (await db.rescueTeams.get(teamId))!
  await comm.send(comm.create({
    messageType: 'ASSIGNMENT', emergencyId, destinationNodeId: teamAddress(teamId), severity: effectiveSeverity(e), latitude: e.lat, longitude: e.lng,
    payload: { assignmentId: a.id, teamId, teamName: team.name, instructions, emergency: { name: e.name, category: e.category, peopleAffected: e.peopleAffected, injuryInfo: e.injuryInfo, description: e.description, createdAt: e.createdAt, originNodeId: e.originNodeId, citizenId: e.citizenId, battery: e.battery, unverified: !e.verified } },
  }))
  if (e.originNodeId !== comm.nodeId) await comm.send(comm.create({ messageType: 'STATUS_UPDATE', emergencyId, destinationNodeId: e.originNodeId, severity: effectiveSeverity(e), latitude: e.lat, longitude: e.lng, payload: { status: 'RESCUE_ASSIGNED', assignedTeamId: teamId } }))
  await audit('assignment.create', { actorId, actorRole: 'COMMAND_CENTER', target: a.id, detail: `${emergencyId} -> ${teamId}` })
  return a
}

/** Rescue team accepts or rejects (rejection requires a reason). */
export async function respondToAssignment(assignmentId: string, accept: boolean, reason: string | undefined, comm: CommunicationManager): Promise<Assignment> {
  await assertCan('assignment.respond')
  const db = getDb()
  if (!accept && !reason?.trim()) throw new Error('A reason is required to reject an assignment')
  const a = await db.transaction('rw', [db.assignments, db.rescueTeams, db.emergencies], async () => {
    const x = await db.assignments.get(assignmentId); if (!x) throw new Error('Unknown assignment')
    if (x.status !== 'RECEIVED') throw new Error(`Assignment already ${x.status.toLowerCase()}`)
    const now = nowIso()
    await db.assignments.update(assignmentId, { status: accept ? 'ACCEPTED' : 'REJECTED', rejectReason: accept ? undefined : reason!.trim(), updatedAt: now })
    if (!accept) {
      await db.rescueTeams.update(x.teamId, { availability: 'AVAILABLE', updatedAt: now })
      await db.emergencies.update(x.emergencyId, { assignedTeamId: undefined, updatedAt: now })
    }
    return (await db.assignments.get(assignmentId))!
  })
  const e = await db.emergencies.get(a.emergencyId)
  await comm.send(comm.create({ messageType: 'ASSIGNMENT_RESPONSE', emergencyId: a.emergencyId, destinationNodeId: COMMAND_CENTER_ID, severity: e ? effectiveSeverity(e) : 'LOW', latitude: e?.lat, longitude: e?.lng, payload: { assignmentId, teamId: a.teamId, status: a.status, reason: a.rejectReason } }))
  await audit(accept ? 'assignment.accept' : 'assignment.reject', { actorRole: 'RESCUE_TEAM', target: assignmentId, detail: reason })
  return a
}

export interface ProgressInput { stage: AssignmentStatus; note?: string; rescued?: number; injured?: number; medicalNeeds?: string; resourcesNeeded?: string; completedAt?: string }
/** Progress must follow the documented workflow in order (one step at a time). */
export async function updateProgress(assignmentId: string, p: ProgressInput, comm: CommunicationManager): Promise<RescueUpdate> {
  await assertCan('assignment.update')
  const db = getDb()
  const { upd, a } = await db.transaction('rw', [db.assignments, db.rescueUpdates, db.rescueTeams], async () => {
    const x = await db.assignments.get(assignmentId); if (!x) throw new Error('Unknown assignment')
    const cur = ASSIGNMENT_FLOW.indexOf(x.status), nxt = ASSIGNMENT_FLOW.indexOf(p.stage)
    if (nxt < 0 || nxt !== cur + 1) throw new Error(`Cannot move from "${x.status}" to "${p.stage}"`)
    const now = nowIso()
    const u: RescueUpdate = { id: uid('upd'), assignmentId, emergencyId: x.emergencyId, teamId: x.teamId, stage: p.stage, note: p.note, rescued: p.rescued, injured: p.injured, medicalNeeds: p.medicalNeeds, resourcesNeeded: p.resourcesNeeded, completedAt: p.stage === 'COMPLETED' ? p.completedAt ?? now : undefined, createdAt: now }
    await db.rescueUpdates.add(u)
    await db.assignments.update(assignmentId, { status: p.stage, updatedAt: now })
    if (p.stage === 'COMPLETED') await db.rescueTeams.update(x.teamId, { availability: 'RETURNING', updatedAt: now })
    return { upd: u, a: x }
  })
  const e = await db.emergencies.get(a.emergencyId)
  await comm.send(comm.create({ messageType: 'RESCUE_UPDATE', emergencyId: a.emergencyId, destinationNodeId: COMMAND_CENTER_ID, severity: e ? effectiveSeverity(e) : 'LOW', latitude: e?.lat, longitude: e?.lng,
    payload: { updateId: upd.id, assignmentId, teamId: a.teamId, stage: p.stage, note: p.note, rescued: p.rescued, injured: p.injured, medicalNeeds: p.medicalNeeds, resourcesNeeded: p.resourcesNeeded, completedAt: upd.completedAt } }))
  if (p.stage === 'COMPLETED') await advanceStatus(a.emergencyId, 'RESOLVED')
  return upd
}

/** Periodic position report so the command center can track the team (position travels in the message header). */
/** Repeated in every status report: a single lost check-in message must not leave the command center out of date. */
const checkInFields = (t: { checkInAt?: string; checkInEveryMin?: number }) => (t.checkInAt ? { checkInAt: t.checkInAt, checkInEveryMin: t.checkInEveryMin ?? 0 } : {})
export async function reportTeamPosition(teamId: string, lat: number, lng: number, comm: CommunicationManager) {
  const t = await getDb().rescueTeams.get(teamId); if (!t) return
  await comm.send(comm.create({ messageType: 'TEAM_STATUS', emergencyId: `team-${teamId}`, destinationNodeId: COMMAND_CENTER_ID, severity: 'LOW', latitude: lat, longitude: lng, payload: { teamId, name: t.name, availability: t.availability, ...checkInFields(t) } }))
}
export async function setAvailability(teamId: string, availability: Availability, comm: CommunicationManager) {
  await assertCan('assignment.update')
  const db = getDb()
  const t = await db.rescueTeams.get(teamId); if (!t) throw new Error('Unknown team')
  await db.rescueTeams.update(teamId, { availability, updatedAt: nowIso() })
  await comm.send(comm.create({ messageType: 'TEAM_STATUS', emergencyId: `team-${teamId}`, destinationNodeId: COMMAND_CENTER_ID, severity: 'LOW', payload: { teamId, name: t.name, availability, ...checkInFields(t) } }))
}
