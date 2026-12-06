import { vi } from 'vitest'
import { Mesh } from '../meshHarness'
import { makeNode, newKey } from '../helpers'
import { getDb } from '@/database/db'
import { createSOS, recoverOrphanSOS } from '@/services/emergency'
import { assignTeam, respondToAssignment, updateProgress } from '@/services/assignment'
import { decodeMessage } from '@/communication/MessageSerializer'
import { COMMAND_CENTER_ID } from '@/communication/schema'
import { uid } from '@/utils/id'
import type { Severity } from '@/types'

let seq = 0
const sosIn = (sev: Severity = 'HIGH') => ({ citizenId: 'c', name: 'A' + seq, category: 'OTHER' as const, peopleAffected: 1, lat: 50 + ++seq * 0.01, lng: 1, locationSource: 'MANUAL' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: sev, description: '', commPriority: 'NORMAL' as const })
async function secureNet(extra: Record<string, string[]> = {}) {
  const m = new Mesh(); await m.add('cmd', 'COMMAND_CENTER', null); await m.add('rel', 'RELAY', null); await m.add('cit', 'CITIZEN', null)
  const roles: Record<string, 'RELAY' | 'CITIZEN' | 'RESCUE_TEAM'> = { rel: 'RELAY', cit: 'CITIZEN' }
  for (const [id, aliases] of Object.entries(extra)) { await m.add(id, 'RESCUE_TEAM', null, aliases); roles[id] = 'RESCUE_TEAM'; m.link(id, 'rel') }
  m.link('cit', 'rel'); m.link('rel', 'cmd'); await m.secure('cmd', roles); return { m, cmd: m.nodes.get('cmd')!, cit: m.nodes.get('cit')!, rel: m.nodes.get('rel')! }
}
const st = async (n: { use(): void }, id: string) => { n.use(); return (await getDb().emergencies.get(id))?.status }

describe('delivery reliability', () => {
  it('simultaneous SOS: five alerts created at the same instant are each delivered, stored and acknowledged exactly once', async () => {
    const { m, cmd, cit } = await secureNet(); cit.use(); const es = await Promise.all([1, 2, 3, 4, 5].map(() => createSOS(sosIn(), cit.comm))); expect(new Set(es.map((e) => e.id)).size).toBe(5)
    await m.pump(); cmd.use(); expect(await cmd.db.emergencies.count()).toBe(5); for (const e of es) { expect(await st(cit, e.id)).toBe('RECEIVED_BY_COMMAND'); expect(await st(cmd, e.id)).toBe('RECEIVED_BY_COMMAND') }
    cit.use(); expect(await cit.db.acknowledgements.count()).toBe(5)
  })
  it('multiple destinations: assignments reach ONLY their addressed team, instructions reach ONLY the citizen', async () => {
    const { m, cmd, cit } = await secureNet({ t1: ['team:T1'], t2: ['team:T2'] }); cit.use(); const e1 = await createSOS(sosIn(), cit.comm), e2 = await createSOS(sosIn(), cit.comm); await m.pump(); cmd.use()
    for (const id of ['T1', 'T2']) await cmd.db.rescueTeams.add({ id, userId: 'u' + id, name: 'Team ' + id, leaderName: 'L', availability: 'AVAILABLE', resources: { vehicles: 0, medKits: 0, boats: 0, radios: 0, personnel: 0 }, createdAt: '', updatedAt: '' })
    await assignTeam(e1.id, 'T1', 'go north', 'u', cmd.comm); await assignTeam(e2.id, 'T2', 'go south', 'u', cmd.comm); await m.pump()
    const t1 = m.nodes.get('t1')!, t2 = m.nodes.get('t2')!; t1.use(); expect((await t1.db.assignments.toArray()).map((a) => a.emergencyId)).toEqual([e1.id]); t2.use(); expect((await t2.db.assignments.toArray()).map((a) => a.emergencyId)).toEqual([e2.id])
    cit.use(); expect((await cit.db.emergencies.get(e1.id))!.status).toBe('RESCUE_ASSIGNED'); expect((await cit.db.emergencies.get(e2.id))!.status).toBe('RESCUE_ASSIGNED')
  })
  it('repeated acknowledgements (the same ACK delivered five times) are idempotent', async () => {
    const { m, cmd, cit } = await secureNet(); cit.use(); const e = await createSOS(sosIn(), cit.comm); m.drop = null; await m.pump()
    cmd.use(); const ackFrames = cmd.tr.sent.length; void ackFrames; const ack = (await cit.db.messages.where('messageType').equals('ACK').first())!; cit.use()
    const { encodeMessage } = await import('@/communication/MessageSerializer'); for (let i = 0; i < 5; i++) await cit.comm.onFrame('local', encodeMessage(ack.envelope as never))
    expect(await st(cit, e.id)).toBe('RECEIVED_BY_COMMAND'); expect(await cit.db.acknowledgements.count()).toBe(1)
  })
  it('stale/poisoned routing never blocks a CRITICAL SOS, and delays a HIGH one by at most one retry', async () => {
    const { m, cmd, cit, rel } = await secureNet(); cit.use(); await createSOS(sosIn('LOW'), cit.comm); await m.pump() // teaches real routes
    for (const n of [cit, rel]) { n.use(); n.comm.routes.learn('command-center', 'ghost', 1); n.comm.routes.confirm('command-center', 'ghost') } // best, freshest route points at a node that does not exist
    cit.use(); const crit = await createSOS(sosIn('CRITICAL'), cit.comm); await m.pump(); expect(await st(cmd, crit.id)).toBe('RECEIVED_BY_COMMAND')
    const t0 = Date.now(); cit.use(); const high = await createSOS(sosIn('HIGH'), cit.comm); await m.pump(t0 + 1); await m.pump(t0 + 120_000); expect(await st(cmd, high.id)).toBe('RECEIVED_BY_COMMAND') // directed copy lost, un-hinted retry delivered
    cit.use(); expect(cit.comm.routes.state('command-center')).not.toBe('NONE')
  })
  it('reordered packets: rescue updates arriving in reverse order still end in a consistent COMPLETED/RESOLVED state', async () => {
    const key = newKey(); const cit = await makeNode('CITIZEN', { key, nodeId: 'cit' }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd' }); const team = await makeNode('RESCUE_TEAM', { key, nodeId: 'team', aliases: ['team:T1'] })
    cit.use(); const e = await createSOS(sosIn(), cit.comm); await cit.comm.flush(Date.now() + 1); await cit.comm.idle(); cmd.use(); for (const f of cit.tr.sent) await cmd.comm.onFrame('local', f)
    await cmd.db.rescueTeams.add({ id: 'T1', userId: 'u', name: 'T', leaderName: 'L', availability: 'AVAILABLE', resources: { vehicles: 0, medKits: 0, boats: 0, radios: 0, personnel: 0 }, createdAt: '', updatedAt: '' })
    const a = await assignTeam(e.id, 'T1', undefined, 'u', cmd.comm); await cmd.comm.flush(Date.now() + 1); await cmd.comm.idle(); team.use(); for (const f of cmd.tr.sent.splice(0)) await team.comm.onFrame('local', f)
    await respondToAssignment(a.id, true, undefined, team.comm); for (const s of ['EN_ROUTE', 'REACHED', 'IN_PROGRESS', 'VICTIM_RESCUED', 'COMPLETED'] as const) await updateProgress(a.id, { stage: s }, team.comm)
    await team.comm.flush(Date.now() + 1e7); await team.comm.idle(); const frames = team.tr.sent.splice(0).filter((f) => ['RESCUE_UPDATE', 'ASSIGNMENT_RESPONSE'].includes(decodeMessage(f).messageType)); expect(frames.length).toBeGreaterThanOrEqual(6)
    cmd.use(); await Promise.all([...frames].reverse().map((f) => cmd.comm.onFrame('local', f))); expect((await cmd.db.assignments.get(a.id))!.status).toBe('COMPLETED'); expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RESOLVED'); expect(await cmd.db.rescueUpdates.count()).toBe(5)
  })
  it('message expiry: stale routine messages expire without transmission; an expired SOS is NOT forgotten — a fresh one is queued', async () => {
    const n = await makeNode('CITIZEN', { key: newKey(), connect: false }); n.use(); const ins = await n.comm.send(n.comm.create({ messageType: 'INSTRUCTION', emergencyId: 'E1', destinationNodeId: 'x', severity: 'LOW', payload: { text: 'old' } }))
    const e = await createSOS(sosIn('CRITICAL'), n.comm); await n.tr.connect(); n.tr.sent.length = 0; await n.comm.flush(Date.now() + 25 * 3600_000); await n.comm.idle()
    expect((await n.db.messageQueue.get(ins.messageId))!.state).toBe('EXPIRED'); expect(n.tr.sent.map((f) => decodeMessage(f).messageType)).not.toContain('INSTRUCTION')
    await n.comm.flush(Date.now() + 73 * 3600_000); await n.comm.idle(); const sosItems = (await n.db.messageQueue.toArray()).filter((q) => q.envelope.emergencyId === e.id); expect(sosItems.some((q) => q.state === 'EXPIRED')).toBe(true)
    expect(await recoverOrphanSOS(n.comm)).toBe(1); expect((await n.db.messageQueue.toArray()).filter((q) => q.envelope.emergencyId === e.id && q.state === 'PENDING').length).toBe(1)
  })
  it('restart during transmission followed by a duplicate retransmission still yields exactly one stored emergency', async () => {
    const key = newKey(); const cit = await makeNode('CITIZEN', { key, nodeId: 'cit' }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd', dbDedup: true }); cit.use(); await createSOS(sosIn(), cit.comm); await cit.comm.flush(Date.now() + 1); await cit.comm.idle()
    const f = cit.tr.sent[0]; cmd.use(); await cmd.comm.onFrame('local', f); await cit.comm.flush(Date.now() + 40_000); await cit.comm.idle(); cmd.use(); for (const x of cit.tr.sent) await cmd.comm.onFrame('local', x); expect(await cmd.db.emergencies.count()).toBe(1); void uid; void COMMAND_CENTER_ID; void vi
  })
  it('a sender that restarted and LOST its attempt counter is still re-ACKed immediately (transmission clock, not attempt count)', async () => {
    const { m, cmd, cit } = await secureNet(); cit.use(); const e = await createSOS(sosIn(), cit.comm); m.drop = (_f, _t, f) => decodeMessage(f).messageType === 'ACK'; await m.pump(); m.drop = null; cit.use(); expect(await st(cit, e.id)).not.toBe('RECEIVED_BY_COMMAND')
    await cit.db.messageQueue.toCollection().modify({ attempts: 0, nextAttemptAt: 0 }) // the "attempts" write was lost in the crash
    await m.pump(Date.now() + 3000); expect(await st(cit, e.id)).toBe('RECEIVED_BY_COMMAND'); cmd.use(); expect(await cmd.db.emergencies.count()).toBe(1)
  })
})
