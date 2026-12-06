import { vi } from 'vitest'
import { Mesh } from '../meshHarness'
import { makeNode, newKey } from '../helpers'
import { RescueLinkDB, setDb, getDb, StorageError, safely } from '@/database/db'
import { createSOS, recoverOrphanSOS } from '@/services/emergency'
import { reclaimSpace, tryOpen, salvage, resetDatabase } from '@/database/maintenance'
import { decodeMessage } from '@/communication/MessageSerializer'
import { uid } from '@/utils/id'
import type { Emergency } from '@/types'

let seq = 0
const sosIn = () => ({ citizenId: 'c', name: 'A', category: 'FIRE' as const, peopleAffected: 1, lat: 30 + ++seq * 0.01, lng: 1, locationSource: 'MANUAL' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: 'CRITICAL' as const, description: '', commPriority: 'URGENT' as const })
const quota = () => Object.assign(new Error('storage full'), { name: 'QuotaExceededError' })
const row = (o: Partial<Emergency> = {}): Emergency => ({ id: 'EMG-' + uid().slice(0, 12).toUpperCase(), citizenId: 'c', name: 'N', category: 'FIRE', peopleAffected: 1, lat: 1, lng: 2, locationSource: 'GPS', locationCapturedAt: new Date().toISOString(), injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'HIGH', computedSeverity: 'CRITICAL', priorityRules: [], description: '', commPriority: 'NORMAL', status: 'CREATED', originNodeId: 'x', verified: true, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), isOutgoing: true, ...o })

describe('no critical SOS disappears silently', () => {
  it('crash between saving the emergency and queueing it: the orphan is re-queued on restart (once)', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const e = row(); await n.db.emergencies.add(e)
    expect(await n.db.messageQueue.count()).toBe(0); expect(await recoverOrphanSOS(n.comm)).toBe(1); await n.comm.flush(Date.now() + 1); await n.comm.idle()
    expect(n.tr.sent.length).toBeGreaterThan(0); const m = decodeMessage(n.tr.sent[0]); expect(m.emergencyId).toBe(e.id); expect(m.messageType).toBe('SOS'); expect(m.severity).toBe('CRITICAL')
    expect(await recoverOrphanSOS(n.comm)).toBe(0) // idempotent: a live queue entry exists now
    expect((await n.db.auditLogs.toArray()).some((a) => a.action === 'sos.recovered')).toBe(true)
  })
  it('an SOS whose queue entry FAILED or EXPIRED is queued again with a fresh message; acknowledged ones are left alone', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const e = await createSOS(sosIn(), n.comm); await n.comm.idle()
    const q = (await n.db.messageQueue.toArray()).find((x) => x.envelope.messageType === 'SOS')!; await n.db.messageQueue.update(q.messageId, { state: 'EXPIRED' })
    expect(await recoverOrphanSOS(n.comm)).toBe(1); const states = (await n.db.messageQueue.toArray()).filter((x) => x.envelope.emergencyId === e.id).map((x) => x.state); expect(states).toContain('EXPIRED'); expect(states.filter((s) => s !== 'EXPIRED').length).toBe(1)
    await n.db.emergencies.update(e.id, { status: 'RECEIVED_BY_COMMAND' }); await n.db.messageQueue.toCollection().modify({ state: 'EXPIRED' }); expect(await recoverOrphanSOS(n.comm)).toBe(0)
  })
  it('crash during transmission: a driver that throws mid-send does not lose the message or reject the flush; it stays queued and is retried', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const real = n.tr.send.bind(n.tr); n.tr.send = async () => { throw new Error('USB unplugged mid-write') }
    const e = await createSOS(sosIn(), n.comm); await n.comm.idle(); await expect(n.comm.flush(Date.now() + 60_000)).resolves.toBeUndefined()
    const q = (await n.db.messageQueue.toArray()).find((x) => x.envelope.emergencyId === e.id)!; expect(q.state).toBe('PENDING'); expect(q.lastError).toMatch(/crashed/); expect(q.attempts).toBeGreaterThan(0)
    n.tr.send = real; await n.comm.flush(Date.now() + 10 * 60_000); await n.comm.idle(); expect((await n.db.messageQueue.get(q.messageId))!.state).toBe('AWAITING_ACK'); expect(n.tr.sent.length).toBe(1)
  })
  it('process killed mid-flight (TRANSMITTING) and browser restart: everything is still in the database and delivery resumes', async () => {
    const n = await makeNode('CITIZEN', { key: newKey(), connect: false }); n.use(); const e = await createSOS(sosIn(), n.comm); await n.comm.idle()
    const q = (await n.db.messageQueue.toArray())[0]; await n.db.messageQueue.update(q.messageId, { state: 'TRANSMITTING' }); const name = n.db.name; n.db.close()
    const reopened = new RescueLinkDB(name); await reopened.open(); setDb(reopened)
    const { recoverQueue } = await import('@/communication/MessageQueue'); expect((await recoverQueue()).recovered).toBe(1); expect((await reopened.messageQueue.get(q.messageId))!.state).toBe('PENDING'); expect((await reopened.emergencies.get(e.id))!.name).toBe('A')
  })
})

describe('storage quota errors', () => {
  it('QuotaExceededError triggers reclaim of expired/regenerable data (never emergencies) and the write is retried', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const old = Date.now() - 100 * 3600_000
    await n.db.seenMessages.bulkPut([{ messageId: 'old1', seenAt: old }, { messageId: 'old2', seenAt: old }, { messageId: 'recent', seenAt: Date.now() }])
    await n.db.emergencies.add(row({ id: 'EMG-KEEPME-0001' })); const spy = vi.spyOn(n.db.emergencies, 'add').mockRejectedValueOnce(quota())
    const e = await createSOS(sosIn(), n.comm); expect(spy).toHaveBeenCalledTimes(2); expect(e.id).toBeTruthy(); expect(await n.db.seenMessages.count()).toBe(1); expect(await n.db.emergencies.get('EMG-KEEPME-0001')).toBeTruthy()
  })
  it('when space cannot be freed the user gets a clear StorageError and no phantom record is created', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const before = await n.db.emergencies.count(); vi.spyOn(n.db.emergencies, 'add').mockRejectedValue(quota())
    await expect(createSOS(sosIn(), n.comm)).rejects.toThrow(StorageError); await expect(createSOS(sosIn(), n.comm)).rejects.toThrow(/storage is full/i); expect(await n.db.emergencies.count()).toBe(before)
  })
  it('queue write hits quota AFTER the emergency was saved: the SOS stays stored, the user is told, and it is re-queued automatically later', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const spy = vi.spyOn(n.db.messageQueue, 'add').mockRejectedValue(quota())
    await expect(createSOS(sosIn(), n.comm)).rejects.toThrow(/saved on this device but could not be queued/); const [e] = await n.db.emergencies.toArray(); expect(e.status).toBe('CREATED'); expect(await n.db.messageQueue.count()).toBe(0)
    spy.mockRestore(); expect(await recoverOrphanSOS(n.comm)).toBe(1); await n.comm.flush(Date.now() + 1); await n.comm.idle(); expect(n.tr.sent.length).toBeGreaterThan(0)
  })
  it('reclaimSpace removes only expired/regenerable rows', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const old = Date.now() - 100 * 3600_000
    await n.db.messageQueue.add({ messageId: 'done', envelope: {} as never, kind: 'ORIGIN', priority: 1, state: 'ACKED', attempts: 1, maxAttempts: 8, nextAttemptAt: 0, createdAt: old, expiresAt: old, requiresAck: true })
    await n.db.messageQueue.add({ messageId: 'live', envelope: {} as never, kind: 'ORIGIN', priority: 1, state: 'AWAITING_ACK', attempts: 1, maxAttempts: 8, nextAttemptAt: 0, createdAt: old, expiresAt: old + 1e12, requiresAck: true })
    const r = await reclaimSpace(); expect(r.queue).toBe(1); expect(await n.db.messageQueue.get('live')).toBeTruthy(); expect(await n.db.messageQueue.get('done')).toBeUndefined()
    await expect(safely('x', async () => { throw quota() }, async () => undefined)).rejects.toThrow(StorageError)
  })
})

describe('lost acknowledgements, duplicates and database recovery', () => {
  it('a lost ACK is recovered: the origin retries, the destination re-ACKs without re-processing, and the status completes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); try {
      const m = new Mesh(); await m.add('cit', 'CITIZEN', null); await m.add('cmd', 'COMMAND_CENTER', null); m.link('cit', 'cmd'); await m.secure('cmd', { cit: 'CITIZEN' })
      const cit = m.nodes.get('cit')!, cmd = m.nodes.get('cmd')!; let lost = 0; m.drop = (_f, _t, f) => { const k = decodeMessage(f).messageType === 'ACK'; if (k) lost++; return k }
      cit.use(); const e = await createSOS(sosIn(), cit.comm); await m.pump(); expect(lost).toBeGreaterThan(0); cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).not.toBe('RECEIVED_BY_COMMAND')
      cmd.use(); let handled = 0; cmd.comm.onMessage((x) => { if (x.messageType === 'SOS') handled++ }); m.drop = null
      vi.setSystemTime(Date.now() + 120_000); await m.pump(Date.now()); cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND'); expect(handled).toBe(0) // duplicate was not reprocessed
      cmd.use(); expect(await cmd.db.emergencies.count()).toBe(1)
    } finally { vi.useRealTimers() }
  })
  it('a storm of duplicate copies (same packet over 3 transports, 10 times) is processed exactly once', async () => {
    const key = newKey(); const c = await makeNode('CITIZEN', { key, nodeId: 'c1' }); const cmd = await makeNode('COMMAND_CENTER', { key, nodeId: 'cmd', dbDedup: true })
    c.use(); await createSOS(sosIn(), c.comm); await c.comm.flush(Date.now() + 1); await c.comm.idle(); const f = c.tr.sent[0]; cmd.use(); let n = 0; cmd.comm.onMessage(() => { n++ })
    await Promise.all(Array.from({ length: 10 }, (_, i) => cmd.comm.onFrame(i % 3 === 0 ? 'bluetooth' : i % 3 === 1 ? 'lora' : 'local', f))); expect(n).toBe(1); expect(await cmd.db.emergencies.count()).toBe(1)
  })
  it('database open failures are classified and never destroy data; salvage returns readable tables even if one is damaged; reset is explicit', async () => {
    const db = new RescueLinkDB('rec-' + Math.random()); await db.open(); setDb(db); await db.citizens.add({ id: 'c1', userId: 'u', name: 'Keep', createdAt: '', updatedAt: '' })
    const bad = Object.assign(new Error('x'), { name: 'VersionError' }); const spy = vi.spyOn(db, 'open').mockRejectedValueOnce(bad); const r = await tryOpen(); expect(r).toMatchObject({ ok: false, kind: 'VERSION' }); spy.mockRestore(); expect((await tryOpen()).ok).toBe(true)
    vi.spyOn(db.messages, 'toArray').mockRejectedValue(new Error('corrupt block')); const s = await salvage(); expect(s.unreadable).toContain('messages'); expect((s.readable.citizens as { name: string }[])[0].name).toBe('Keep'); expect(Object.keys(s.readable)).not.toContain('keystore')
    vi.restoreAllMocks(); await resetDatabase(); expect(await getDb().citizens.count()).toBe(0); expect((await getDb().auditLogs.toArray()).some((a) => a.action === 'db.reset')).toBe(true)
  })
})

describe('half-applied acknowledgement', () => {
  it('an ACK that was persisted while the page died before the status moved is repaired from the stored evidence (no false "queued", no invented delivery)', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const e = await createSOS(sosIn(), n.comm); await n.comm.idle(); await n.db.emergencies.update(e.id, { status: 'QUEUED' })
    expect(await recoverOrphanSOS(n.comm)).toBe(0); expect((await n.db.emergencies.get(e.id))!.status).toBe('QUEUED') // no evidence yet → unchanged, stays honest
    const q = (await n.db.messageQueue.toArray())[0]; await n.db.messageQueue.update(q.messageId, { state: 'ACKED' }); await n.db.acknowledgements.put({ id: 'a1', messageId: q.messageId, emergencyId: e.id, fromNodeId: 'cmd', stage: 'RECEIVED', receivedAt: '' })
    expect(await recoverOrphanSOS(n.comm)).toBe(0); expect((await n.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
    await n.db.acknowledgements.put({ id: 'a2', messageId: q.messageId, emergencyId: e.id, fromNodeId: 'cmd', stage: 'ACKNOWLEDGED', receivedAt: '' }); await n.db.emergencies.update(e.id, { status: 'QUEUED' }); await recoverOrphanSOS(n.comm); expect((await n.db.emergencies.get(e.id))!.status).toBe('ACKNOWLEDGED')
  })
})
