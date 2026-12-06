import { vi } from 'vitest'
import { Mesh } from '../meshHarness'
import { RescueLinkDB, setDb, getDb } from '@/database/db'
import { initAuthority, getTrust, getAuthority, issueCert, verifyCert, getNodeId, getIdentity, isRevoked, type CertRole } from '@/security/identity'
import { installKey, generateRaw, activeVersion, listKeyRecords, getKeysForVersion, exportRaw } from '@/security/keyring'
import { createEnrolmentRequest, issueProvisioningBundle, importProvisioningBundle, revokeDevice, rotateKey, resetDeviceIdentity, isSelfRevoked, applyCrl } from '@/security/provisioning'
import { exportEncrypted, decryptBackup, restoreAll } from '@/database/backup'
import { createSOS } from '@/services/emergency'
import { exportAll } from '@/database/backup'

const mkdb = async (name: string, nodeId: string) => { const d = new RescueLinkDB(`${name}-${Math.random()}`); await d.open(); setDb(d); await d.applicationSettings.put({ key: 'node.id', value: nodeId, updatedAt: '' }); return d }
let seq = 0
const sosIn = () => ({ citizenId: 'c', name: 'A', category: 'FIRE' as const, peopleAffected: 1, lat: 40 + ++seq * 0.01, lng: 1, locationSource: 'MANUAL' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const })
const drops = async (n: { use(): void }, a: string) => { n.use(); return getDb().auditLogs.where('action').equals(a).count() }
async function net(roles: Record<string, CertRole> = { rel: 'RELAY', dev: 'CITIZEN', dev2: 'CITIZEN' }) {
  const m = new Mesh(); await m.add('cmd', 'COMMAND_CENTER', null); for (const id of Object.keys(roles)) await m.add(id, roles[id] === 'RELAY' ? 'RELAY' : 'CITIZEN', null)
  for (const id of Object.keys(roles)) if (id !== 'rel') m.link(id, 'rel'); m.link('rel', 'cmd'); const trust = await m.secure('cmd', roles); return { m, trust, cmd: m.nodes.get('cmd')!, get: (id: string) => m.nodes.get(id)! }
}

describe('certificate validation', () => {
  it('expired, not-yet-valid, foreign-authority, tampered and revoked certificates are all refused', async () => {
    await mkdb('cv', 'cmd-node'); const trust = await initAuthority({ name: 'HQ' }); const auth = (await getAuthority())!; const id = (await getIdentity(false))!
    const mk = (now?: number) => issueCert(auth, { nodeId: 'dev-1', role: 'CITIZEN', signPub: id.signPub, ecdhPub: id.ecdhPub }, now)
    const good = await mk(); expect((await verifyCert(good, trust)).ok).toBe(true)
    const old = await mk(Date.now() - 800 * 86400_000); expect(await verifyCert(old, trust)).toMatchObject({ ok: false, reason: expect.stringMatching(/expired/) })
    const future = await mk(Date.now() + 5 * 86400_000); expect(await verifyCert(future, trust)).toMatchObject({ ok: false })
    const forged = [...good] as typeof good; forged[2] = 'COMMAND_CENTER'; expect(await verifyCert(forged, trust)).toMatchObject({ ok: false, reason: expect.stringMatching(/signature/) }) // role escalation by editing the cert
    await mkdb('cv2', 'other'); const rogue = await initAuthority({ name: 'ROGUE' }); const rcert = await issueCert((await getAuthority())!, { nodeId: 'dev-1', role: 'COMMAND_CENTER', signPub: id.signPub, ecdhPub: id.ecdhPub }); expect(await verifyCert(rcert, trust)).toMatchObject({ ok: false, reason: expect.stringMatching(/different authority/) }); void rogue
    expect(await verifyCert(good, { ...trust, crl: { ...trust.crl, revoked: ['dev-1'] } })).toMatchObject({ ok: false, reason: 'device revoked' }); expect(await verifyCert(['x'] as never, trust)).toMatchObject({ ok: false })
  })
})

describe('lost devices, revocation and backups', () => {
  it('a revoked device cannot regain trust by restoring an old backup — on the authority OR on the device', async () => {
    const a = await mkdb('auth', 'cmd-node'); const trust = await initAuthority({ name: 'HQ' }); await installKey(generateRaw(), 1)
    const dev = await mkdb('dev', 'dev-node'); const req = await createEnrolmentRequest('Lost phone')
    setDb(a); const bundle = await issueProvisioningBundle(req, 'CITIZEN'); const oldBackup = await decryptBackup(await exportEncrypted('backup-passphrase', 1000), 'backup-passphrase') // taken while the device was still trusted
    setDb(dev); await importProvisioningBundle(bundle.code, trust.fingerprint); const devOld = await decryptBackup(await exportEncrypted('backup-passphrase', 1000), 'backup-passphrase')
    setDb(a); const auditBefore = await a.auditLogs.count(); await revokeDevice('dev-node', null); expect(await isRevoked('dev-node')).toBe(true)
    await restoreAll(oldBackup) // authority restores the pre-revocation backup
    expect((await a.devices.get('dev-node'))!.revoked).toBe(true); expect((await getTrust())!.crl.revoked).toContain('dev-node'); await expect(issueProvisioningBundle(req, 'CITIZEN')).rejects.toThrow(/revoked/)
    expect(await a.auditLogs.count()).toBeGreaterThanOrEqual(auditBefore); expect((await a.auditLogs.toArray()).some((l) => l.action === 'device.revoke')).toBe(true) // audit trail survived the restore
    // the revoked device learns of it, then restores ITS old backup: still no trust, keystore untouched
    setDb(dev); expect(await applyCrl((await (async () => { setDb(a); const t = await getTrust(); setDb(dev); return t!.crl })()))).toBe(true); expect(await isSelfRevoked()).toBe(true)
    await restoreAll(devOld); expect(await isSelfRevoked()).toBe(true); setDb(a); const req2 = await (async () => { setDb(dev); return createEnrolmentRequest('Lost phone again') })(); setDb(a); await expect(issueProvisioningBundle(req2, 'CITIZEN')).rejects.toThrow(/revoked/)
    setDb(dev); await expect(importProvisioningBundle(bundle.code, trust.fingerprint)).rejects.toThrow(/REVOKED/)
  })
  it('lost-device recovery: revoke, rotate without it, enrol the replacement as a NEW identity that works on the current key', async () => {
    const { m, cmd, get } = await net(); const lost = get('dev'); void lost; cmd.use(); const r = await revokeDevice('dev', cmd.comm); expect(r.rotatedTo).toBe(2); await m.pump()
    const dev = get('dev'); dev.use(); const newId = await resetDeviceIdentity(); expect(newId).not.toBe('dev'); expect(await getTrust()).toBeUndefined(); expect(await activeVersion()).toBeNull() // old identity + keys gone, local data kept
    const req = await createEnrolmentRequest('Replacement phone'); cmd.use(); const b = await issueProvisioningBundle(req, 'CITIZEN'); const fp = (await getTrust())!.fingerprint; dev.use(); const imp = await importProvisioningBundle(b.code, fp); expect(imp.keyVersion).toBe(2)
    cmd.use(); expect(await isRevoked('dev')).toBe(true); expect(await isRevoked(newId)).toBe(false)
  })
})

describe('key-recovery scenarios (offline devices)', () => {
  afterEach(() => vi.useRealTimers())
  it('A — misses ONE rotation: caught up automatically through its next message, never downgraded', async () => {
    const { m, cmd, get } = await net(); const d = get('dev2'); m.cut('dev2', 'rel'); cmd.use(); await rotateKey(cmd.comm, { graceMs: 3600_000 }); await m.pump(); d.use(); expect(await activeVersion()).toBe(1)
    m.link('dev2', 'rel'); d.use(); await createSOS(sosIn(), d.comm); await m.pump(); d.use(); expect(await activeVersion()).toBe(2); expect((await listKeyRecords()).map((r) => r.version).sort()).toEqual([1, 2])
  })
  it('B — misses SEVERAL rotations inside the grace window: jumps straight to the newest key in one step', async () => {
    const { m, cmd, get } = await net(); const d = get('dev2'); m.cut('dev2', 'rel'); for (let i = 0; i < 3; i++) { cmd.use(); await rotateKey(cmd.comm, { graceMs: 6 * 3600_000 }); await m.pump() }
    cmd.use(); expect(await activeVersion()).toBe(4); m.link('dev2', 'rel'); d.use(); const e = await createSOS(sosIn(), d.comm); await m.pump(); d.use(); expect(await activeVersion()).toBe(4)
    cmd.use(); expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND') // and its SOS was not lost on the way
  })
  it('C — offline for DAYS (grace expired): messages are refused, the device is told its key is outdated, and ONLY an explicit new bundle restores it (no silent fallback)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); const { m, cmd, get, trust } = await net(); const d = get('dev2'); m.cut('dev2', 'rel'); cmd.use(); await rotateKey(cmd.comm, { graceMs: 3600_000 }); await m.pump()
    vi.setSystemTime(Date.now() + 3 * 86400_000) // three days later
    m.link('dev2', 'rel'); d.use(); await createSOS(sosIn(), d.comm); await m.pump(); expect((await drops(cmd, 'comm.drop.keyversion')) + (await drops(get('rel'), 'comm.drop.keyversion'))).toBeGreaterThan(0) // refused by the first certified node it reaches
    d.use(); expect(await activeVersion()).toBe(1); expect(await getKeysForVersion(2)).toBeNull(); get('rel').use(); await get('rel').comm.sendHello(); await m.pump(); d.use(); expect(d.comm.getSnapshot().unknownKeyDrops).toBeGreaterThan(0) // UI shows "key outdated — re-provision"
    d.use(); const req = await createEnrolmentRequest('dev2 again'); cmd.use(); const b = await issueProvisioningBundle(req, 'CITIZEN'); d.use(); await importProvisioningBundle(b.code, trust.fingerprint); expect(await activeVersion()).toBe(2)
    const e = await createSOS(sosIn(), d.comm); await m.pump(Date.now()); cmd.use(); expect((await cmd.db.emergencies.get(e.id))?.status).toBe('RECEIVED_BY_COMMAND')
  })
  it('D — the command-center device is replaced: devices refuse the new authority silently-never; they accept it only with an explicit replace, and old-authority certificates stop working', async () => {
    const { m, get, trust: t1 } = await net(); const d = get('dev'); d.use(); const id = await getNodeId(); void id
    const newCmd = await m.add('cmd2', 'COMMAND_CENTER', null); newCmd.use(); const t2 = await initAuthority({ name: 'HQ-2' }); await installKey(generateRaw(), 1); expect(t2.fingerprint).not.toBe(t1.fingerprint)
    d.use(); const req = await createEnrolmentRequest('dev'); newCmd.use(); const b = await issueProvisioningBundle(req, 'CITIZEN'); d.use()
    await expect(importProvisioningBundle(b.code, t2.fingerprint)).rejects.toThrow(/already trusts authority/); expect((await getTrust())!.fingerprint).toBe(t1.fingerprint) // nothing changed
    await expect(importProvisioningBundle(b.code, t1.fingerprint, { replaceTrust: true })).rejects.toThrow(/fingerprint mismatch/) // still needs the human check of the NEW authority
    await importProvisioningBundle(b.code, t2.fingerprint, { replaceTrust: true }); expect((await getTrust())!.fingerprint).toBe(t2.fingerprint); expect(await activeVersion()).toBe(1)
    m.link('dev', 'cmd2'); d.use(); const e = await createSOS(sosIn(), d.comm); await m.pump(); newCmd.use(); expect((await newCmd.db.emergencies.get(e.id))?.status).toBe('RECEIVED_BY_COMMAND')
    // the old authority's certificate no longer verifies on this device
    const oldCmd = m.nodes.get('cmd')!; oldCmd.use(); const oldCert = (await getTrust())!.cert; d.use(); expect(await verifyCert(oldCert, (await getTrust())!)).toMatchObject({ ok: false, reason: expect.stringMatching(/different authority/) })
  })
  it('E — a device revoked WHILE DISCONNECTED never gets the new key, is refused on return, and is told it was revoked (so it stops trusting itself)', async () => {
    const { m, cmd, get } = await net(); const d = get('dev2'); m.cut('dev2', 'rel'); cmd.use(); await revokeDevice('dev2', cmd.comm); await m.pump(); d.use(); expect(await activeVersion()).toBe(1); expect(await isSelfRevoked()).toBe(false)
    m.link('dev2', 'rel'); d.use(); await createSOS(sosIn(), d.comm); await m.pump(); expect((await drops(cmd, 'comm.drop.revoked')) + (await drops(get('rel'), 'comm.drop.revoked'))).toBeGreaterThan(0); cmd.use(); expect(await cmd.db.emergencies.count()).toBe(0)
    d.use(); expect(await isSelfRevoked()).toBe(true); expect(await activeVersion()).toBe(1); expect(d.comm.getSnapshot().selfRevoked).toBe(true) // told, but still holding only its old key — no new key, no upgrade
    const req = await createEnrolmentRequest('x'); cmd.use(); await expect(issueProvisioningBundle(req, 'CITIZEN')).rejects.toThrow(/revoked/)
  })
})

describe('authority-device recovery', () => {
  it('losing the authority keystore means a NEW authority and explicit re-provisioning; the exported keyring + backups never restore authority powers', async () => {
    const a = await mkdb('a1', 'cmd-node'); await initAuthority({ name: 'HQ' }); await installKey(generateRaw(), 1); const raw = await exportRaw(1)
    const backup = await decryptBackup(await exportEncrypted('backup-passphrase', 1000), 'backup-passphrase'); void a
    const replacement = await mkdb('a2', 'cmd-node-2'); await restoreAll(backup) // data only…
    expect(await getAuthority()).toBeUndefined(); expect(await getTrust()).toBeUndefined(); await expect(rotateKey(null)).rejects.toThrow(/Only the authority/); await expect(issueProvisioningBundle('RLE1-x', 'CITIZEN')).rejects.toThrow(/Only the authority/)
    await initAuthority({ name: 'HQ-replacement' }); expect(await getAuthority()).toBeTruthy(); await installKey(raw, 1) // authority may reuse the network key via encrypted keyring export; devices still must re-pin the NEW authority
    expect((await exportAll()).tables).not.toHaveProperty('keystore'); void replacement
  })
})
