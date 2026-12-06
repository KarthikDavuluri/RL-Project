/** Audit probes: each asserts the CORRECT behaviour. Failures here = bugs found by the audit. */
import { makeNode, newKey, deliverAll } from '../helpers'
import { createSOS } from '@/services/emergency'
import { BluetoothTransport } from '@/communication/BluetoothTransport'
import { COMMAND_CENTER_ID } from '@/communication/schema'
import { buildAck } from '@/communication/MessageAcknowledgement'
import { seal, getNetworkKeys } from '@/communication/MessageEncryption'
import { encodeMessage } from '@/communication/MessageSerializer'
import { getDb } from '@/database/db'

const sosIn = { citizenId: 'c', name: 'A', category: 'FIRE' as const, peopleAffected: 1, lat: 1, lng: 1, locationSource: 'MANUAL' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const }

describe('audit probes', () => {
  it('P1 simultaneous duplicate frames are processed exactly once', async () => {
    const key = newKey(); const c = await makeNode('CITIZEN', { key, nodeId: 'cit' }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd', dbDedup: true })
    c.use(); await createSOS(sosIn, c.comm); await c.comm.flush(Date.now() + 1); const f = c.tr.sent[0]
    cmd.use(); let n = 0; cmd.comm.onMessage(() => { n++ })
    await Promise.all([1, 2, 3, 4].map(() => cmd.comm.onFrame('local', f))); expect(n).toBe(1)
  })
  it('P2 concurrent BLE sends never interleave chunks', async () => {
    const writes: number[][] = []
    const rx = { writeValueWithoutResponse: async (v: Uint8Array) => { await new Promise((r) => setTimeout(r, Math.random() * 3)); writes.push(Array.from(v)) } }
    const tx = { startNotifications: async () => undefined, addEventListener: () => undefined }
    const dev = { name: 'b', id: 'd', gatt: { connected: true, connect: async () => ({ getPrimaryService: async () => ({ getCharacteristic: async (c: string) => (c.includes('6e400002') ? rx : tx) }) }), disconnect() {} }, addEventListener() {}, removeEventListener() {} }
    const t = new BluetoothTransport({ bluetooth: { getAvailability: async () => true, requestDevice: async () => dev } as unknown as Bluetooth }); await t.initialize(); await t.connect()
    await Promise.all([t.send(new Uint8Array(60).fill(1)), t.send(new Uint8Array(60).fill(2))])
    const seq = writes.flat(); const runs = seq.join('').replace(/(1)+/g, 'A').replace(/(2)+/g, 'B'); expect(runs === 'AB' || runs === 'BA').toBe(true)
  })
  it('P3 an ACK from a node that is not the destination is rejected', async () => {
    const key = newKey(); const c = await makeNode('CITIZEN', { key, nodeId: 'cit' }); c.use()
    const m = c.comm.create({ messageType: 'INSTRUCTION', emergencyId: 'E1', destinationNodeId: 'node-x', severity: 'LOW', payload: { text: 'hi' } }); await c.comm.send(m)
    const evil = buildAck({ ...m, sourceNodeId: 'cit' }, 'evil-node'); const sealed = await seal(evil, await getNetworkKeys())
    await c.comm.onFrame('local', encodeMessage(sealed))
    expect((await getDb().messageQueue.get(m.messageId))!.state).not.toBe('ACKED')
  })
  it('P4 a crashed in-flight (TRANSMITTING) queue item is recovered on restart', async () => {
    const c = await makeNode('CITIZEN', { key: newKey() }); c.use(); const m = c.comm.create({ messageType: 'SOS', emergencyId: 'E1', destinationNodeId: COMMAND_CENTER_ID, severity: 'HIGH', payload: {} })
    await c.comm.send(m); await getDb().messageQueue.update(m.messageId, { state: 'TRANSMITTING' }); c.tr.sent.length = 0
    const { recoverQueue } = await import('@/communication/MessageQueue'); await recoverQueue(); expect((await getDb().messageQueue.get(m.messageId))!.state).toBe('PENDING')
  })
  it('P5 simulated (SIM-) emergency ids are refused by a real command node', async () => {
    const key = newKey(); const c = await makeNode('CITIZEN', { key, nodeId: 'cit' }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd' })
    c.use(); await c.comm.send(c.comm.create({ messageType: 'SOS', emergencyId: 'SIM-1', destinationNodeId: COMMAND_CENTER_ID, severity: 'LOW', payload: { citizenId: 'c', name: 'x', category: 'FIRE', peopleAffected: 1, injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'LOW', description: '', commPriority: 'NORMAL', locationSource: 'GPS', locationCapturedAt: new Date().toISOString() } }))
    await c.comm.flush(Date.now() + 1); await deliverAll(c, cmd); cmd.use(); expect(await cmd.db.emergencies.count()).toBe(0)
  })
  it('P6 the SOS id shown in the form is the id that is actually used', async () => {
    const c = await makeNode('CITIZEN', { key: newKey() }); c.use(); const e = await createSOS({ ...sosIn, id: 'EMG-FORM-123' } as never, c.comm); expect(e.id).toBe('EMG-FORM-123')
  })
})
