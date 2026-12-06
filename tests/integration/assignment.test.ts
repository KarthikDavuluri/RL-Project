import { makeNode, newKey } from '../helpers'
import { assignTeam, respondToAssignment } from '@/services/assignment'
import { createSOS } from '@/services/emergency'
import { setupAdmin, provisionRescueTeam } from '@/services/auth'

describe('incident assignment (command center)', () => {
  async function setup() {
    const n = await makeNode('COMMAND_CENTER', { key: newKey(), nodeId: 'cmd' }); n.use()
    const admin = await setupAdmin('boss', 'Boss', 'Passw0rd!'); const a = (await provisionRescueTeam(admin, { username: 'alpha', password: 'Passw0rd!', teamName: 'Alpha', leaderName: 'L1' })).team
    const b = (await provisionRescueTeam(admin, { username: 'bravo', password: 'Passw0rd!', teamName: 'Bravo', leaderName: 'L2' })).team
    const e = await createSOS({ citizenId: 'c', name: 'A', category: 'FIRE', peopleAffected: 1, lat: 1 + Math.random(), lng: 1, locationSource: 'MANUAL', injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'HIGH', description: '', commPriority: 'HIGH' }, n.comm)
    return { n, admin, a, b, e }
  }
  it('assigning is idempotent, marks the team BUSY and the emergency RESCUE_ASSIGNED', async () => {
    const { n, admin, a, e } = await setup(); const x = await assignTeam(e.id, a.id, 'go', admin.id, n.comm); const y = await assignTeam(e.id, a.id, 'go', admin.id, n.comm)
    expect(y.id).toBe(x.id); expect(await n.db.assignments.count()).toBe(1); expect((await n.db.rescueTeams.get(a.id))!.availability).toBe('BUSY'); expect((await n.db.emergencies.get(e.id))!.status).toBe('RESCUE_ASSIGNED')
  })
  it('an unavailable team or unknown emergency is refused', async () => {
    const { n, admin, a, e } = await setup(); await n.db.rescueTeams.update(a.id, { availability: 'UNAVAILABLE' })
    await expect(assignTeam(e.id, a.id, undefined, admin.id, n.comm)).rejects.toThrow(/unavailable/); await expect(assignTeam('nope', a.id, undefined, admin.id, n.comm)).rejects.toThrow(/Unknown emergency/)
  })
  it('rejection frees the team and the incident can be reassigned to another team', async () => {
    const { n, admin, a, b, e } = await setup(); const x = await assignTeam(e.id, a.id, undefined, admin.id, n.comm)
    await respondToAssignment(x.id, false, 'vehicle disabled', n.comm); expect((await n.db.rescueTeams.get(a.id))!.availability).toBe('AVAILABLE'); expect((await n.db.emergencies.get(e.id))!.assignedTeamId).toBeUndefined()
    const y = await assignTeam(e.id, b.id, undefined, admin.id, n.comm); expect(y.teamId).toBe(b.id); expect((await n.db.emergencies.get(e.id))!.assignedTeamId).toBe(b.id)
  })
  it('an assignment that already has a response cannot be answered twice', async () => {
    const { n, admin, a, e } = await setup(); const x = await assignTeam(e.id, a.id, undefined, admin.id, n.comm); await respondToAssignment(x.id, true, undefined, n.comm); await expect(respondToAssignment(x.id, false, 'changed mind', n.comm)).rejects.toThrow(/already/)
  })
})
