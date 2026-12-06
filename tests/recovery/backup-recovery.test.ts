import { vi } from 'vitest'
import { makeNode, newKey } from '../helpers'
import { RescueLinkDB, setDb } from '@/database/db'
import { exportEncrypted, decryptBackup, restoreAll, exportAll, isEncryptedBackup } from '@/database/backup'
import { assignTeam } from '@/services/assignment'
import { createSOS } from '@/services/emergency'
import { audit } from '@/database/audit'

const quotaless = async () => { const d = new RescueLinkDB('bk-' + Math.random()); await d.open(); setDb(d); return d }
const user = (id: string, username: string) => ({ id, username, displayName: username, role: 'CITIZEN' as const, passwordHash: 'h', salt: 's', iterations: 1, createdAt: '', updatedAt: '' })

describe('database and backup recovery', () => {
  it('an interrupted multi-table transaction leaves NO partial state (assignTeam fails halfway → nothing is written)', async () => {
    const n = await makeNode('COMMAND_CENTER', { key: newKey() }); n.use()
    await n.db.rescueTeams.add({ id: 'T1', userId: 'u', name: 'T', leaderName: 'L', availability: 'AVAILABLE', resources: { vehicles: 0, medKits: 0, boats: 0, radios: 0, personnel: 0 }, createdAt: '', updatedAt: '' })
    const e = await createSOS({ citizenId: 'c', name: 'A', category: 'FIRE', peopleAffected: 1, lat: 1, lng: 1, locationSource: 'MANUAL', injuryLevel: 'NONE', injuryInfo: '', selfSeverity: 'HIGH', description: '', commPriority: 'HIGH' }, n.comm)
    vi.spyOn(n.db.rescueTeams, 'update').mockRejectedValueOnce(new Error('disk error mid-transaction'))
    await expect(assignTeam(e.id, 'T1', undefined, 'u', n.comm)).rejects.toThrow(/disk error/)
    expect(await n.db.assignments.count()).toBe(0); expect((await n.db.emergencies.get(e.id))!.assignedTeamId).toBeUndefined(); expect((await n.db.rescueTeams.get('T1'))!.availability).toBe('AVAILABLE'); vi.restoreAllMocks()
    await expect(assignTeam(e.id, 'T1', undefined, 'u', n.comm)).resolves.toBeTruthy() // and a clean retry works
  })
  it('a restore that fails midway is rolled back completely — existing data is untouched', async () => {
    const d = await quotaless(); await d.users.add(user('keep', 'keeper')); await d.citizens.add({ id: 'c1', userId: 'keep', name: 'Keep Me', createdAt: '', updatedAt: '' })
    const bad = { app: 'rescuelink', version: 3, exportedAt: '', profile: '', tables: { citizens: [{ id: 'c2', userId: 'x', name: 'New', createdAt: '', updatedAt: '' }], users: [user('a', 'dup'), user('b', 'dup')] } } // duplicate unique username
    await expect(restoreAll(bad)).rejects.toThrow(); expect(await d.users.count()).toBe(1); expect((await d.citizens.toArray()).map((c) => c.name)).toEqual(['Keep Me'])
  })
  it('backup integrity: tampered, truncated, wrong-passphrase and foreign files are rejected; the right passphrase round-trips; audit log is never erased by a restore', async () => {
    const d = await quotaless(); await d.users.add(user('u1', 'ann')); await audit('test.before'); const enc = await exportEncrypted('correct horse battery', 1000); expect(isEncryptedBackup(enc)).toBe(true)
    await expect(decryptBackup({ ...enc, ct: enc.ct.slice(0, -8) + 'AAAAAAAA' }, 'correct horse battery')).rejects.toThrow(); await expect(decryptBackup({ ...enc, iv: enc.iv.replace(/.$/, enc.iv.endsWith('A') ? 'B' : 'A') }, 'correct horse battery')).rejects.toThrow()
    await expect(decryptBackup({ ...enc, salt: 'AAAAAAAAAAAAAAAAAAAAAA==' }, 'correct horse battery')).rejects.toThrow(); await expect(decryptBackup(enc, 'not the passphrase')).rejects.toThrow(/Wrong passphrase/)
    await expect(restoreAll('{"app":"rescuelink","tables":')).rejects.toThrow(/valid RescueLink backup/); await expect(restoreAll({ app: 'other', tables: {} })).rejects.toThrow(); await expect(restoreAll(null)).rejects.toThrow()
    const plain = await decryptBackup(enc, 'correct horse battery'); const before = await d.auditLogs.count(); await d.users.clear(); await restoreAll({ ...plain, tables: { ...plain.tables, auditLogs: [] } })
    expect(await d.users.count()).toBe(1); expect(await d.auditLogs.count()).toBeGreaterThanOrEqual(before) // a backup with an emptied audit log cannot erase evidence
  })
  it('backups carry no key material at all, so a restored device must be re-provisioned (documented recovery path)', async () => {
    const n = await makeNode('CITIZEN', { key: newKey() }); n.use(); const b = await exportAll(); expect(JSON.stringify(b)).not.toMatch(/wrapped|vault|keyring|privateKey/); expect(Object.keys(b.tables)).not.toContain('keystore')
  })
})
