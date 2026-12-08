/** Welfare check-in timer for rescue teams: if a team stops confirming it is safe, the command center is alerted. */
import { getDb } from '@/database/db'
import { nowIso } from '@/utils/id'
import { assertCan } from '@/security/authz'
import { COMMAND_CENTER_ID } from '@/communication/schema'
import type { CommunicationManager } from '@/communication/CommunicationManager'
import type { RescueTeam } from '@/types'

export const CHECKIN_CHOICES = [0, 15, 30, 60, 120]
/** Allowance for the message to arrive before the command center raises the alarm. */
export const CHECKIN_GRACE_MS = 60_000

export const checkInDueAt = (t: Pick<RescueTeam, 'checkInAt' | 'checkInEveryMin'>): number | null =>
  t.checkInEveryMin && t.checkInAt ? Date.parse(t.checkInAt) + t.checkInEveryMin * 60_000 : null
export const isOverdue = (t: Pick<RescueTeam, 'checkInAt' | 'checkInEveryMin'>, now = Date.now()) => {
  const due = checkInDueAt(t)
  return due !== null && now > due + CHECKIN_GRACE_MS
}

async function save(teamId: string, everyMin: number, comm: CommunicationManager) {
  await assertCan('assignment.update')
  const db = getDb()
  const t = await db.rescueTeams.get(teamId); if (!t) throw new Error('Unknown team')
  const checkInAt = nowIso()
  await db.rescueTeams.update(teamId, { checkInAt, checkInEveryMin: everyMin, updatedAt: checkInAt })
  await comm.send(comm.create({ messageType: 'TEAM_STATUS', emergencyId: `team-${teamId}`, destinationNodeId: COMMAND_CENTER_ID, severity: everyMin ? 'MEDIUM' : 'LOW', payload: { teamId, name: t.name, availability: t.availability, checkInAt, checkInEveryMin: everyMin } }))
}
/** Start, change or (0) stop the timer. */
export const setCheckInTimer = (teamId: string, everyMin: number, comm: CommunicationManager) => save(teamId, Math.min(240, Math.max(0, Math.round(everyMin))), comm)
export async function checkIn(teamId: string, comm: CommunicationManager) {
  const t = await getDb().rescueTeams.get(teamId)
  if (!t?.checkInEveryMin) throw new Error('Start the check-in timer first')
  await save(teamId, t.checkInEveryMin, comm)
}
