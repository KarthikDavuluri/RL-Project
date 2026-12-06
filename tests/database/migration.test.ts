import Dexie from 'dexie'
import { RescueLinkDB, setDb, TABLE_NAMES, getDb } from '@/database/db'
import { exportAll, restoreAll, exportEncrypted, decryptBackup, isEncryptedBackup } from '@/database/backup'
import { Blob as NodeBlob } from 'node:buffer'

const V1 = { users: 'id, &username, role, linkedId', citizens: 'id, userId', rescueTeams: 'id, userId, availability', teamMembers: 'id, teamId', emergencies: 'id, citizenId, status, computedSeverity, createdAt, assignedTeamId', assignments: 'id, emergencyId, teamId, status', rescueUpdates: 'id, assignmentId, emergencyId, teamId, createdAt', communicationNodes: 'id, type, state', messages: 'messageId, emergencyId, direction, messageType, receivedAt', messageQueue: 'messageId, state, priority, nextAttemptAt', acknowledgements: 'id, messageId, emergencyId', shelters: 'id, packageId', hospitals: 'id, packageId', mapPackages: 'id', disasterZones: 'id, packageId', incidentReports: 'id, emergencyId', auditLogs: 'id, at, action', applicationSettings: 'key' }
const V2 = { ...V1, seenMessages: 'messageId, seenAt', mapTiles: 'key, packageId' }

describe('IndexedDB migrations never destroy data', () => {
  it('v1 → v4: existing records survive, v2 backfill runs, v3/v4 tables/indexes appear', async () => {
    const name = 'mig-' + Math.random(); const old = new Dexie(name); old.version(1).stores(V1); await old.open()
    await old.table('users').add({ id: 'u1', username: 'boss', role: 'COMMAND_CENTER', passwordHash: 'h', salt: 's', iterations: 1 })
    await old.table('emergencies').add({ id: 'E1', citizenId: 'c', status: 'QUEUED', computedSeverity: 'HIGH', createdAt: '2026-01-01T00:00:00Z', name: 'Old Record', category: 'FIRE' })
    await old.table('incidentReports').add({ id: 'r1', title: 'keep me', body: '', authorId: 'u1', createdAt: '2026-01-02' }); old.close()
    const db = new RescueLinkDB(name); await db.open(); setDb(db)
    expect((await db.users.get('u1'))!.username).toBe('boss'); const e = (await db.emergencies.get('E1'))!; expect(e.name).toBe('Old Record'); expect(e.verified).toBe(true); expect(e.priorityRules).toEqual([])
    expect(db.verno).toBe(4); expect(db.tables.map((t) => t.name)).toEqual(expect.arrayContaining(['routes', 'routeEntries', 'keystore', 'devices', 'seenMessages', 'mapTiles']))
    expect((await db.incidentReports.orderBy('createdAt').toArray())[0].id).toBe('r1') // new index works on old rows
    await db.routes.put({ destination: 'n', nextHop: 'h', hops: 1, updatedAt: 1 }); expect(await db.routes.count()).toBe(1)
  })
  it('v2 → v3: purely additive', async () => {
    const name = 'mig2-' + Math.random(); const old = new Dexie(name); old.version(1).stores(V1); old.version(2).stores(V2); await old.open()
    await old.table('messageQueue').add({ messageId: 'm1', state: 'AWAITING_ACK', priority: 9, nextAttemptAt: 1 }); await old.table('seenMessages').add({ messageId: 'x', seenAt: 5 }); old.close()
    const db = new RescueLinkDB(name); await db.open(); expect((await db.messageQueue.get('m1'))!.state).toBe('AWAITING_ACK'); expect(await db.seenMessages.count()).toBe(1)
  })
  it('TABLE_NAMES covers every data table except bulky tiles and the secret keystore (never exported)', async () => {
    const db = new RescueLinkDB('t-' + Math.random()); await db.open(); const names = db.tables.map((t) => t.name).filter((n) => n !== 'mapTiles' && n !== 'keystore').sort(); expect([...TABLE_NAMES].sort()).toEqual(names)
  })
  it('plain and encrypted backups round-trip; wrong passphrase and tampering fail; restore is atomic', async () => {
    const db = new RescueLinkDB('bk-' + Math.random()); await db.open(); setDb(db)
    await db.users.add({ id: 'u', username: 'a', displayName: 'A', role: 'COMMAND_CENTER', passwordHash: 'x', salt: 'y', iterations: 1, createdAt: '', updatedAt: '' }); await db.routes.put({ destination: 'n', nextHop: 'h', hops: 1, updatedAt: 1 })
    const enc = await exportEncrypted('correct horse battery', 1000); expect(isEncryptedBackup(enc)).toBe(true); expect(JSON.stringify(enc)).not.toContain('"username"')
    await expect(decryptBackup(enc, 'wrong passphrase!')).rejects.toThrow(/Wrong passphrase/); await expect(decryptBackup({ ...enc, ct: enc.ct.slice(0, -4) + 'AAAA' }, 'correct horse battery')).rejects.toThrow()
    await expect(exportEncrypted('short', 1000)).rejects.toThrow(/8 characters/)
    await db.users.clear(); await db.routes.clear(); const n = await restoreAll(await decryptBackup(enc, 'correct horse battery')); expect(n).toBeGreaterThanOrEqual(2); expect(await db.users.count()).toBe(1); expect(await db.routes.count()).toBe(1)
    await expect(restoreAll({ app: 'rescuelink', tables: { users: 'nope' } })).rejects.toThrow(/valid RescueLink backup/); await expect(restoreAll({ app: 'rescuelink', tables: { evil: [] } })).rejects.toThrow()
    expect(await db.users.count()).toBe(1); void getDb; void NodeBlob
  })
  it('a v2-format backup (no routes table) still restores', async () => {
    const db = new RescueLinkDB('bk2-' + Math.random()); await db.open(); setDb(db); expect(await restoreAll({ app: 'rescuelink', version: 2, exportedAt: '', profile: '', tables: { citizens: [{ id: 'c1', userId: 'u', name: 'N', createdAt: '', updatedAt: '' }] } } as never)).toBe(1)
  })
})
