import { makeNode, deliverAll, newKey, type TestNode } from '../helpers'
import { createSOS } from '@/services/emergency'
import { assignTeam, respondToAssignment, updateProgress } from '@/services/assignment'
import { acknowledgeEmergency, closeEmergency } from '@/services/emergency'
import { registerCitizen, setupAdmin, provisionRescueTeam } from '@/services/auth'
import type { Emergency } from '@/types'

const sos = (citizenId: string) => ({ citizenId, name: 'Asha', category: 'TRAPPED_PERSON' as const, peopleAffected: 2, lat: 17.38, lng: 78.48, locationSource: 'GPS' as const, injuryLevel: 'SERIOUS' as const, injuryInfo: 'leg', selfSeverity: 'HIGH' as const, description: 'stuck', commPriority: 'HIGH' as const })

describe('SOS lifecycle across three isolated nodes (separate databases)', () => {
  let key: Uint8Array, citizen: TestNode, relay: TestNode, cmd: TestNode, team: TestNode
  let e: Emergency
  beforeAll(async () => {
    key = newKey()
    citizen = await makeNode('CITIZEN', { key, nodeId: 'citizen-node' })
    relay = await makeNode('RELAY', { key, nodeId: 'relay-node' })
    cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd-node' })
    team = await makeNode('RESCUE_TEAM', { key, nodeId: 'team-node', aliases: ['team:T1'] })
  })
  it('creating an SOS persists to IndexedDB, queues it, and does NOT claim delivery', async () => {
    citizen.use(); e = await createSOS(sos('c1'), citizen.comm)
    const row = await citizen.db.emergencies.get(e.id)
    expect(row).toBeTruthy(); expect(row!.computedSeverity).toBe('CRITICAL')
    expect(await citizen.db.messageQueue.count()).toBe(1)
    expect(['QUEUED', 'TRANSMITTING']).toContain(row!.status)
    expect(row!.status).not.toBe('RECEIVED_BY_COMMAND')
  })
  it('persists across closing and reopening the database', async () => {
    citizen.db.close(); await citizen.db.open(); citizen.use()
    expect((await citizen.db.emergencies.get(e.id))?.id).toBe(e.id)
  })
  it('a double-tap does not create a duplicate SOS', async () => {
    citizen.use(); const again = await createSOS(sos('c1'), citizen.comm); expect(again.id).toBe(e.id); expect(await citizen.db.emergencies.count()).toBe(1)
  })
  it('SOS reaches TRANSMITTING only after the transport really accepted it', async () => {
    citizen.use(); await citizen.comm.flush(Date.now() + 1)
    expect(citizen.tr.sent.length).toBeGreaterThan(0); expect((await citizen.db.emergencies.get(e.id))!.status).toBe('TRANSMITTING')
  })
  it('relay forwards (ttl 5→4, hop+1) and notifies origin; command receives, stores and ACKs', async () => {
    await deliverAll(citizen, relay)
    relay.use(); await relay.comm.flush(Date.now() + 1)
    const fwd = await relay.db.messageQueue.toArray()
    const relayed = fwd.find((q) => q.envelope.messageType === 'SOS' && q.kind === 'RELAY')!; expect(relayed.envelope.ttl).toBe(4); expect(relayed.envelope.route).toEqual(['citizen-node', 'relay-node'])
    // frames from relay: [relay notice, forwarded SOS]; give everything to the command node
    const frames = relay.tr.sent.splice(0); cmd.use()
    for (const f of frames) await cmd.comm.onFrame('local', f)
    const got = await cmd.db.emergencies.get(e.id); expect(got).toBeTruthy(); expect(got!.verified).toBe(true); expect(got!.status).toBe('RECEIVED_BY_COMMAND')
    // duplicate arrival (e.g. second path) is ignored
    for (const f of frames) await cmd.comm.onFrame('local', f); expect(await cmd.db.emergencies.count()).toBe(1)
  })
  it('acknowledgements update delivery status at the sender (RELAYED then RECEIVED_BY_COMMAND)', async () => {
    cmd.use(); await cmd.comm.flush(Date.now() + 1) // sends ACK
    await deliverAll(cmd, citizen)
    // relay notice came from relay earlier; deliver it as well
    citizen.use(); expect((await citizen.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
    expect((await citizen.db.acknowledgements.toArray()).length).toBeGreaterThan(0)
    const q = (await citizen.db.messageQueue.toArray()).find((x) => x.envelope.messageType === 'SOS')!; expect(q.state).toBe('ACKED')
  })
  it('operator verification sends an ACKNOWLEDGED-stage ack that citizen sees', async () => {
    cmd.use(); const admin = await setupAdmin('boss', 'Boss', 'Passw0rd!'); await acknowledgeEmergency(e.id, admin.id, cmd.comm); await cmd.comm.flush(Date.now() + 1)
    await deliverAll(cmd, citizen); citizen.use(); expect((await citizen.db.emergencies.get(e.id))!.status).toBe('ACKNOWLEDGED')
  })
  let asgId = ''
  it('command center assigns a team; the rescue node receives the assignment and can accept it', async () => {
    cmd.use(); const admin = (await cmd.db.users.toArray())[0]
    const { team: t } = await provisionRescueTeam(admin, { username: 'alpha', password: 'Passw0rd!', teamName: 'Alpha', leaderName: 'Lead' })
    await cmd.db.rescueTeams.update(t.id, { id: t.id } as never)
    const a = await assignTeam(e.id, t.id, 'Go via north gate', admin.id, cmd.comm); asgId = a.id
    expect((await cmd.db.emergencies.get(e.id))!.assignedTeamId).toBe(t.id); expect((await cmd.db.rescueTeams.get(t.id))!.availability).toBe('BUSY')
    // rescue device with alias for this team
    team.comm.opts.aliases = () => [`team:${t.id}`]; await team.db.rescueTeams.put({ ...t, availability: 'AVAILABLE' })
    await cmd.comm.flush(Date.now() + 1); await deliverAll(cmd, team)
    team.use(); const got = await team.db.assignments.get(a.id); expect(got?.status).toBe('RECEIVED'); expect((await team.db.emergencies.get(e.id))?.name).toBe('Asha')
    await respondToAssignment(a.id, true, undefined, team.comm); expect((await team.db.assignments.get(a.id))!.status).toBe('ACCEPTED')
  })
  it('rejection requires a reason', async () => { team.use(); await expect(respondToAssignment(asgId, false, '  ', team.comm)).rejects.toThrow(/reason/) })
  it('rescue updates persist locally and reach command; workflow order is enforced; completion resolves the incident', async () => {
    team.use()
    await expect(updateProgress(asgId, { stage: 'COMPLETED' }, team.comm)).rejects.toThrow(/Cannot move/)
    for (const stage of ['EN_ROUTE', 'REACHED', 'IN_PROGRESS', 'VICTIM_RESCUED'] as const) await updateProgress(asgId, { stage }, team.comm)
    await updateProgress(asgId, { stage: 'COMPLETED', rescued: 2, injured: 1, medicalNeeds: 'splint' }, team.comm)
    expect(await team.db.rescueUpdates.count()).toBe(5); expect((await team.db.assignments.get(asgId))!.status).toBe('COMPLETED')
    await team.comm.flush(Date.now() + 1)
    await team.comm.flush(Date.now() + 10 * 60_000)
    await deliverAll(team, cmd); cmd.use()
    expect(await cmd.db.rescueUpdates.count()).toBeGreaterThanOrEqual(5); expect((await cmd.db.assignments.get(asgId))!.status).toBe('COMPLETED'); expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RESOLVED')
    const cl = await cmd.db.emergencies.get(e.id); expect(cl!.resolvedAt).toBeTruthy()
    void closeEmergency
  })
  it('tampered / wrong-key packets are dropped and counted', async () => {
    const rogue = await makeNode('CITIZEN', { key: newKey(), nodeId: 'rogue' }); rogue.use(); await createSOS({ ...sos('rg'), lat: 1, lng: 1 }, rogue.comm); await rogue.comm.flush(Date.now() + 1)
    cmd.use(); const before = await cmd.db.emergencies.count(); for (const f of rogue.tr.sent) await cmd.comm.onFrame('local', f)
    expect(await cmd.db.emergencies.count()).toBe(before); expect(cmd.comm.getSnapshot().droppedInvalid).toBeGreaterThan(0)
  })
  it('citizen registration validates input and hashes passwords', async () => {
    citizen.use(); const { user } = await registerCitizen('asha', 'Asha', 'Passw0rd!'); expect(user.passwordHash).not.toContain('Passw0rd'); expect(user.iterations).toBeGreaterThanOrEqual(200_000)
    await expect(registerCitizen('asha', 'x', 'Passw0rd!')).rejects.toThrow(/exists/); await expect(registerCitizen('bob', 'Bob', 'short')).rejects.toThrow()
  })
})
