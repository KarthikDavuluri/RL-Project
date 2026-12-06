import { Mesh } from '../meshHarness'
import { makeNode, newKey, deliverAll } from '../helpers'
import { createSOS } from '@/services/emergency'
import { COMMAND_CENTER_ID } from '@/communication/schema'
import { ackAllowed } from '@/communication/MessageAcknowledgement'
import { CommunicationManager } from '@/communication/CommunicationManager'
import { DbDedup } from '@/communication/MessageDeduplication'
import { NodeRegistry } from '@/communication/NodeRegistry'
import { CaptureTransport } from '../helpers'
import { installInboundHandlers } from '@/services/inbound'
import { setDb } from '@/database/db'

const sos = { citizenId: 'c1', name: 'Asha', category: 'FIRE' as const, peopleAffected: 2, lat: 17.38, lng: 78.48, locationSource: 'GPS' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const }
async function chain(relays: number) {
  const key = newKey(), m = new Mesh()
  const cit = await m.add('cit', 'CITIZEN', key); const rs = []
  for (let i = 1; i <= relays; i++) rs.push(await m.add(`r${i}`, 'RELAY', key))
  const cmd = await m.add('cmd', 'COMMAND_CENTER', key)
  const ids = ['cit', ...rs.map((_, i) => `r${i + 1}`), 'cmd']; for (let i = 1; i < ids.length; i++) m.link(ids[i - 1], ids[i])
  return { m, cit, cmd, rs, key }
}
let seq = 0
async function fire(cit: Awaited<ReturnType<typeof chain>>['cit']) { cit.use(); return createSOS({ ...sos, lat: sos.lat + ++seq * 0.001 }, cit.comm) }

describe('multi-hop mesh with independent nodes (separate databases)', () => {
  it('delivers across 2 relays, records route + TTL, and the ACK returns to the origin', async () => {
    const { m, cit, cmd } = await chain(2); const e = await fire(cit); await m.pump()
    cmd.use(); const stored = await cmd.db.messages.where('emergencyId').equals(e.id).filter((x) => x.messageType === 'SOS').first()
    expect(stored!.route).toEqual(['cit', 'r1', 'r2']); expect(stored!.envelope.ttl).toBe(3); expect(stored!.envelope.hopCount).toBe(2)
    expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
    cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND'); expect((await cit.db.messageQueue.toArray()).find((q) => q.envelope.messageType === 'SOS')!.state).toBe('ACKED')
  })
  it('TTL 5 reaches 5 forwarding steps and no further', async () => {
    const reached = await chain(4); const e1 = await fire(reached.cit); await reached.m.pump(); reached.cmd.use(); expect(await reached.cmd.db.emergencies.get(e1.id)).toBeTruthy()
    const far = await chain(5); const e2 = await fire(far.cit); await far.m.pump(); far.cmd.use(); expect(await far.cmd.db.emergencies.get(e2.id)).toBeUndefined()
    far.rs[4].use(); expect((await far.rs[4].db.messageQueue.toArray()).some((q) => q.envelope.messageType === 'SOS' && q.kind === 'RELAY')).toBe(false) // last relay saw ttl 1 and did not forward
  })
  it('duplicates over two paths are delivered once; directed ACK uses a single return path', async () => {
    const key = newKey(), m = new Mesh(); const cit = await m.add('cit', 'CITIZEN', key); const a = await m.add('a', 'RELAY', key), b = await m.add('b', 'RELAY', key), cmd = await m.add('cmd', 'COMMAND_CENTER', key)
    m.link('cit', 'a'); m.link('cit', 'b'); m.link('a', 'cmd'); m.link('b', 'cmd')
    cmd.use(); let n = 0; cmd.comm.onMessage((x) => { if (x.messageType === 'SOS') n++ })
    const e = await fire(cit); await m.pump()
    expect(n).toBe(1); cmd.use(); expect(await cmd.db.emergencies.count()).toBe(1)
    const ackForwarders = [a, b].filter((x) => { return true && x }); let forwardedAck = 0
    for (const r of ackForwarders) { r.use(); if ((await r.db.messageQueue.toArray()).some((q) => q.envelope.messageType === 'ACK' && q.kind === 'RELAY')) forwardedAck++ }
    expect(forwardedAck).toBe(1) // the other relay saw the nh hint name someone else and stayed quiet
    cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
  })
  it('network partition: relay holds the SOS; after healing it is delivered and acknowledged', async () => {
    const { m, cit, cmd } = await chain(1); m.cut('r1', 'cmd'); const e = await fire(cit); const t0 = Date.now(); await m.pump(t0 + 1)
    cmd.use(); expect(await cmd.db.emergencies.count()).toBe(0); cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).not.toBe('RECEIVED_BY_COMMAND')
    m.link('r1', 'cmd'); await m.pump(t0 + 10 * 60_000)
    cmd.use(); expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND'); cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
  })
  it('relay releases its held copy once it sees the ACK pass', async () => {
    const { m, cit, rs } = await chain(1); await fire(cit); await m.pump(); rs[0].use()
    expect((await rs[0].db.messageQueue.toArray()).filter((q) => q.envelope.messageType === 'SOS').every((q) => q.state === 'ACKED')).toBe(true)
  })
  it('queue survives an application restart and resumes delivery', async () => {
    const key = newKey(); const cit = await makeNode('CITIZEN', { key, nodeId: 'cit', connect: false }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd' })
    const e = await fire(cit); cit.use(); expect(await cit.db.messageQueue.count()).toBe(1)
    // "restart": brand-new manager + transport over the SAME database
    const tr = new CaptureTransport(); await tr.initialize(); await tr.connect(); cit.use()
    const comm = new CommunicationManager({ nodeId: 'cit', nodeType: 'CITIZEN', name: 'c', transports: [tr], dedup: new DbDedup(), registry: new NodeRegistry(false), persistRoutes: false, flushIntervalMs: 1e9, helloIntervalMs: 1e9 })
    installInboundHandlers(comm); await comm.start(); await tr.connect(); await comm.idle(); await comm.flush(Date.now() + 5000); await comm.idle(); comm.stop()
    expect(tr.sent.length).toBeGreaterThan(0)
    cmd.use(); for (const f of tr.sent) await cmd.comm.onFrame('local', f); expect((await cmd.db.emergencies.get(e.id))).toBeTruthy()
    setDb(cit.db)
  })
  it('replay protection: replayed frames, restarts with persistent dedup, and expired-but-validly-signed frames are all rejected', async () => {
    const key = newKey(); const cit = await makeNode('CITIZEN', { key, nodeId: 'cit' }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd', dbDedup: true })
    await fire(cit); cit.use(); await cit.comm.flush(Date.now() + 1); const f = cit.tr.sent[0]; cmd.use(); let n = 0; cmd.comm.onMessage(() => { n++ })
    await cmd.comm.onFrame('local', f); await cmd.comm.onFrame('local', f); expect(n).toBe(1)
    // restart the command manager: persistent seen-table still blocks the replay
    const tr = new CaptureTransport(); await tr.initialize(); await tr.connect()
    const again = new CommunicationManager({ nodeId: 'cmd', nodeType: 'COMMAND_CENTER', name: 'c', transports: [tr], dedup: new DbDedup(), registry: new NodeRegistry(false), persistRoutes: false }); let n2 = 0; again.onMessage(() => { n2++ })
    await again.onFrame('local', f); expect(n2).toBe(0)
    // old message, valid MAC
    cit.use(); const old = cit.comm.create({ messageType: 'INSTRUCTION', emergencyId: 'E9', destinationNodeId: 'cmd', severity: 'LOW', payload: { text: 'old' } }); old.timestamp = new Date(Date.now() - 100 * 3600_000).toISOString()
    await cit.comm.send(old); cit.tr.sent.length = 0; await cit.comm.flush(Date.now() + 1); cmd.use(); let n3 = 0; again.onMessage(() => { n3++ }); cmd.comm.onMessage(() => { n3++ })
    for (const x of cit.tr.sent) { await cmd.comm.onFrame('local', x); await again.onFrame('local', x) }; expect(n3).toBe(0)
  })
  it('HELLO beacons discover nodes with their type and transports; any authenticated traffic reveals hops', async () => {
    const key = newKey(); const a = await makeNode('RESCUE_TEAM', { key, nodeId: 'team-a' }); const b = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd' })
    a.use(); await a.comm.sendHello(); await deliverAll(a, b); b.use(); const n = b.comm.registry.get('team-a')!
    expect(n).toMatchObject({ type: 'RESCUE_TEAM', state: 'ONLINE' }); expect(n.transports).toContain('local'); expect(b.comm.getSnapshot().peers).toBe(1); expect(b.comm.getSnapshot().meshActive).toBe(true)
  })
  it('critical SOS is forwarded before routine traffic when a relay has a backlog', async () => {
    const key = newKey(); const r = await makeNode('RELAY', { key, nodeId: 'r', connect: false }); r.use()
    for (const [t, s] of [['STATUS_UPDATE', 'LOW'], ['SOS', 'LOW'], ['SOS', 'CRITICAL']] as const) await r.comm.send(r.comm.create({ messageType: t, emergencyId: 'E-' + t + s, destinationNodeId: COMMAND_CENTER_ID, severity: s, payload: {} }))
    await r.tr.connect(); await r.comm.idle(); r.tr.sent.length = 0; await r.comm.flush(Date.now() + 60_000); await r.comm.idle()
    const { decodeMessage } = await import('@/communication/MessageSerializer'); const order = r.tr.sent.map((f) => { const x = decodeMessage(f); return `${x.messageType}:${x.severity}` })
    expect(order.slice(0, 3)).toEqual(['SOS:CRITICAL', 'SOS:LOW', 'STATUS_UPDATE:LOW'])
  })
})
describe('ACK association', () => {
  const orig = (d: string) => ({ emergencyId: 'E1', destinationNodeId: d, direction: 'OUT' })
  it('requires matching emergency, our own outgoing message, and an allowed sender', () => {
    expect(ackAllowed(orig('command-center'), { emergencyId: 'E1', sourceNodeId: 'x' }, 'COMMAND_CENTER')).toBe(true)
    expect(ackAllowed(orig('command-center'), { emergencyId: 'E2', sourceNodeId: 'x' }, 'COMMAND_CENTER')).toBe(false)
    expect(ackAllowed(orig('command-center'), { emergencyId: 'E1', sourceNodeId: 'x' }, 'CITIZEN')).toBe(false)
    expect(ackAllowed({ ...orig('command-center'), direction: 'IN' }, { emergencyId: 'E1', sourceNodeId: 'x' })).toBe(false)
    expect(ackAllowed(orig('node-7'), { emergencyId: 'E1', sourceNodeId: 'node-7' })).toBe(true); expect(ackAllowed(orig('node-7'), { emergencyId: 'E1', sourceNodeId: 'node-8' })).toBe(false)
    expect(ackAllowed(orig('team:T1'), { emergencyId: 'E1', sourceNodeId: 'n' }, 'COMMAND_CENTER')).toBe(false)
  })
})
