import { makeNode } from '../helpers'
import * as Q from '@/communication/MessageQueue'
import { getDb } from '@/database/db'
import { COMMAND_CENTER_ID } from '@/communication/schema'

describe('store-and-forward queue', () => {
  it('failed transmissions stay queued and are retried (not lost)', async () => {
    const n = await makeNode('CITIZEN'); n.tr.fail = true
    const m = n.comm.create({ messageType: 'SOS', emergencyId: 'E1', destinationNodeId: COMMAND_CENTER_ID, severity: 'CRITICAL', payload: {} })
    await n.comm.send(m); await n.comm.flush(Date.now() + 1)
    let item = (await getDb().messageQueue.get(m.messageId))!
    expect(item.state).toBe('PENDING'); expect(item.attempts).toBeGreaterThan(0); expect(item.lastError).toBe('radio busy')
    n.tr.fail = false; await n.comm.flush(item.nextAttemptAt + 1)
    item = (await getDb().messageQueue.get(m.messageId))!; expect(item.state).toBe('AWAITING_ACK'); expect(n.tr.sent.length).toBe(1)
  })
  it('with no transport the message waits without burning retries', async () => {
    const n = await makeNode('CITIZEN', { connect: false })
    const m = n.comm.create({ messageType: 'SOS', emergencyId: 'E1', destinationNodeId: COMMAND_CENTER_ID, severity: 'HIGH', payload: {} })
    await n.comm.send(m); await n.comm.flush(Date.now() + 1)
    const item = (await getDb().messageQueue.get(m.messageId))!; expect(item.state).toBe('PENDING'); expect(item.attempts).toBe(0); expect(item.lastError).toMatch(/No connected/)
    expect((await Q.counts()).pending).toBe(1)
  })
  it('retry limit eventually marks FAILED but keeps the record', async () => {
    const n = await makeNode('CITIZEN'); n.tr.fail = true
    const m = n.comm.create({ messageType: 'INSTRUCTION', emergencyId: 'E1', destinationNodeId: 'x', severity: 'LOW', payload: { text: 'a' } }); await n.comm.send(m)
    let t = Date.now(); for (let i = 0; i < 12; i++) { t += 10 * 60_000; await n.comm.flush(t) }
    const item = (await getDb().messageQueue.get(m.messageId))!; expect(item.state).toBe('FAILED'); expect(item.attempts).toBe(item.maxAttempts)
    await Q.retryNow(m.messageId); expect((await getDb().messageQueue.get(m.messageId))!.state).toBe('PENDING')
  })
  it('critical SOS is sent before lower-priority traffic', async () => {
    const n = await makeNode('CITIZEN', { connect: false })
    for (const [type, sev] of [['STATUS_UPDATE', 'LOW'], ['SOS', 'CRITICAL'], ['SOS', 'LOW']] as const) await n.comm.send(n.comm.create({ messageType: type, emergencyId: 'E' + sev + type, destinationNodeId: COMMAND_CENTER_ID, severity: sev, payload: {} }))
    const order = (await Q.due(Date.now() + 3600_000)).map((i) => `${i.envelope.messageType}:${i.envelope.severity}`); expect(order).toEqual(['SOS:CRITICAL', 'SOS:LOW', 'STATUS_UPDATE:LOW'])
  })
  it('enqueueing the same message twice never duplicates', async () => {
    const n = await makeNode('CITIZEN', { connect: false }); const m = n.comm.create({ messageType: 'SOS', emergencyId: 'E1', destinationNodeId: COMMAND_CENTER_ID, severity: 'LOW', payload: {} })
    await Q.enqueue(m, 'ORIGIN'); await Q.enqueue(m, 'ORIGIN'); expect(await getDb().messageQueue.count()).toBe(1)
  })
  it('a non-physical (same-device) channel never promotes status to Transmitting', async () => {
    const { createSOS } = await import('@/services/emergency')
    const n = await makeNode('CITIZEN'); n.tr.physical = false
    const e = await createSOS({ citizenId: 'c', name: 'A', category: 'FIRE', peopleAffected: 1, lat: 1, lng: 1, locationSource: 'MANUAL', injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'HIGH', description: '', commPriority: 'HIGH' }, n.comm)
    await n.comm.flush(Date.now() + 1); expect(n.tr.sent.length).toBe(1); expect((await getDb().emergencies.get(e.id))!.status).toBe('QUEUED')
  })
})
