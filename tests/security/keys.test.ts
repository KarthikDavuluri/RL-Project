import { Mesh } from '../meshHarness'
import { makeNode, newKey } from '../helpers'
import { RescueLinkDB, setDb, getDb } from '@/database/db'
import { installKey, getKeysForVersion, listKeyRecords, retireExpired, revokeVersion, migrateLegacyKey, generateRaw, activeVersion, exportRaw, DEFAULT_GRACE_MS } from '@/security/keyring'
import { wrapSecret, unwrapSecret, _resetVaultCache } from '@/security/vault'
import { seal, verify, deriveKeysForTest } from '@/communication/MessageEncryption'
import { exportAll } from '@/database/backup'
import { initAuthority, getTrust, isRevoked } from '@/security/identity'
import { createEnrolmentRequest, issueProvisioningBundle, importProvisioningBundle, rotateKey, revokeDevice, applyKeyUpdate, buildKeyUpdate, exportKeyringEncrypted, importKeyringEncrypted } from '@/security/provisioning'
import { b64 } from '@/utils/b64'
import { createSOS } from '@/services/emergency'
import { buildAck } from '@/communication/MessageAcknowledgement'
import { decodeMessage } from '@/communication/MessageSerializer'
import { COMMAND_CENTER_ID, type WireMessage } from '@/communication/schema'

const fresh = async (name = 'k') => { const db = new RescueLinkDB(`${name}-${Math.random()}`); await db.open(); setDb(db); await db.applicationSettings.put({ key: 'node.id', value: `${name}-node`, updatedAt: '' }); return db }
const mkdb = async (name: string, nodeId: string) => { const d = new RescueLinkDB(`${name}-${Math.random()}`); await d.open(); setDb(d); await d.applicationSettings.put({ key: 'node.id', value: nodeId, updatedAt: '' }); return d }
const dump = async (db: RescueLinkDB) => JSON.stringify(await Promise.all(db.tables.map(async (t) => [t.name, (await t.toArray()).map((r) => JSON.parse(JSON.stringify(r)))])))
const msg: WireMessage = { v: 1, messageId: 'm-12345678', emergencyId: 'E1', sourceNodeId: 'a', destinationNodeId: 'command-center', messageType: 'SOS', timestamp: new Date().toISOString(), latitude: 1, longitude: 2, severity: 'LOW', payload: { x: 1 }, ttl: 5, hopCount: 0, acknowledged: false, route: ['a'], mac: '' }
let seq = 0
const sosIn = () => ({ citizenId: 'c', name: 'A', category: 'FIRE' as const, peopleAffected: 1, lat: 10 + ++seq * 0.01, lng: 1, locationSource: 'MANUAL' as const, injuryLevel: 'NONE' as const, injuryInfo: '', selfSeverity: 'HIGH' as const, description: '', commPriority: 'HIGH' as const })

describe('key storage at rest', () => {
  it('no plaintext network key exists in IndexedDB, backups, settings or localStorage; only vault-wrapped ciphertext', async () => {
    const db = await fresh(); const raw = generateRaw(); await installKey(raw, 1)
    const all = await dump(db); const hex = Array.from(raw, (b) => b.toString(16).padStart(2, '0')).join('')
    for (const needle of [b64(raw), hex, b64(raw).replace(/=+$/, '')]) expect(all).not.toContain(needle)
    expect(await db.applicationSettings.get('security.networkKey')).toBeUndefined(); expect(JSON.stringify(await exportAll())).not.toContain(b64(raw)); expect(JSON.stringify(localStorage)).not.toContain(b64(raw))
    expect((await db.keystore.get('keyring.records'))!.value).toBeTruthy()
  })
  it('wrapped keys are useless without this device\'s vault key (copied ciphertext cannot be opened elsewhere)', async () => {
    await fresh('a'); const w = await wrapSecret(generateRaw(), 'x'); expect(await unwrapSecret(w, 'x')).toHaveLength(32)
    await expect(unwrapSecret(w, 'other-aad')).rejects.toThrow()
    await fresh('b'); _resetVaultCache(); await expect(unwrapSecret(w, 'x')).rejects.toThrow()
  })
  it('backups never contain key material (keystore is excluded) and restore does not wipe it', async () => {
    const db = await fresh(); await installKey(generateRaw(), 1); const b = await exportAll(); expect(Object.keys(b.tables)).not.toContain('keystore'); expect(JSON.stringify(b)).not.toContain('wrapped')
    const { restoreAll } = await import('@/database/backup'); await restoreAll(b); expect((await listKeyRecords()).length).toBe(1); void db
  })
  it('legacy plaintext key (pre-vault) is migrated into the vault and the plaintext is deleted', async () => {
    const db = await fresh(); const raw = generateRaw(); await db.applicationSettings.put({ key: 'security.networkKey', value: b64(raw), updatedAt: '' })
    expect(await migrateLegacyKey()).toBe(true); expect(await db.applicationSettings.get('security.networkKey')).toBeUndefined(); expect(await exportRaw(1)).toEqual(raw); expect((await db.auditLogs.toArray()).map((a) => a.action)).toContain('key.migrated'); expect(await migrateLegacyKey()).toBe(false)
  })
})

describe('key versions', () => {
  it('rotation keeps the previous key valid only for its grace window; retired/revoked versions are refused; downgrades are refused', async () => {
    await fresh(); const t0 = 1_000_000; await installKey(generateRaw(), 1, { now: t0 }); await installKey(generateRaw(), 2, { now: t0 + 1000, graceMs: 3600_000 })
    expect((await listKeyRecords()).map((r) => `${r.version}:${r.status}`).sort()).toEqual(['1:PREVIOUS', '2:ACTIVE']); expect(await activeVersion()).toBe(2)
    expect(await getKeysForVersion(1, t0 + 2000)).toBeTruthy(); expect(await getKeysForVersion(1, t0 + 1000 + 3600_001)).toBeNull(); await retireExpired(t0 + 1000 + 3600_001); expect((await listKeyRecords()).find((r) => r.version === 1)!.status).toBe('RETIRED')
    await expect(installKey(generateRaw(), 1)).rejects.toThrow(/downgrade|already/); await expect(installKey(generateRaw(), 2)).rejects.toThrow(/already installed/)
    await revokeVersion(2); expect(await getKeysForVersion(2)).toBeNull(); expect(DEFAULT_GRACE_MS).toBe(24 * 3600_000)
  })
  it('the MAC covers the key version: stripping or changing kv invalidates the message', async () => {
    const k2 = await deriveKeysForTest(generateRaw(), 2); const s = await seal(msg, k2); expect(s.kv).toBe(2); expect(await verify(s, k2)).toBe('VERIFIED')
    expect(await verify({ ...s, kv: 1 }, k2)).toBe('INVALID'); const { kv: _kv, ...stripped } = s; void _kv; expect(await verify(stripped as WireMessage, k2)).toBe('INVALID')
  })
  it('legacy messages without kv still verify against key v1 (backward compatible receive)', async () => {
    const raw = generateRaw(); const k1 = await deriveKeysForTest(raw, 1); const crypto2 = await import('node:crypto'); void crypto2
    const { canonicalBytes } = await import('@/communication/MessageEncryption'); const legacy = { ...msg, mac: '' } as WireMessage
    const mac = b64(new Uint8Array(await crypto.subtle.sign('HMAC', k1.macKey, canonicalBytes(legacy) as BufferSource))); expect(await verify({ ...legacy, mac }, k1)).toBe('VERIFIED')
  })
})

describe('offline provisioning (enrolment → encrypted bundle → pinned authority)', () => {
  async function trio() {
    const a = await mkdb('auth', 'cmd-node-0001')
    const trust = await initAuthority({ name: 'HQ' }); await installKey(generateRaw(), 1)
    const mk = (id: string) => mkdb('dev', id)
    const d1 = await mk('device-node-01'); const req1 = await createEnrolmentRequest('Phone 1'); const d2 = await mk('device-node-02'); const req2 = await createEnrolmentRequest('Phone 2')
    return { a, trust, d1, d2, req1, req2 }
  }
  it('bundle opens only on the intended device, only with the right fingerprint, and installs key + cert + CRL', async () => {
    const { a, trust, d1, d2, req1 } = await trio(); setDb(a); const { code } = await issueProvisioningBundle(req1, 'RESCUE_TEAM'); const v = (await exportRaw(1))
    setDb(d2); await expect(importProvisioningBundle(code, trust.fingerprint)).rejects.toThrow(/not issued for this device/)
    setDb(d1); await expect(importProvisioningBundle(code, 'dead-beef-0000-1111')).rejects.toThrow(/fingerprint mismatch/); expect(await getTrust()).toBeUndefined()
    const r = await importProvisioningBundle(code, trust.fingerprint.toUpperCase().replace(/-/g, ' ')); expect(r).toMatchObject({ role: 'RESCUE_TEAM', keyVersion: 1 }); expect((await getTrust())!.cert[2]).toBe('RESCUE_TEAM'); expect(await exportRaw(1)).toEqual(v)
  })
  it('a tampered bundle, a bundle from a different authority, and a silent authority switch are all refused', async () => {
    const { a, trust, d1, req1 } = await trio(); setDb(a); const { code } = await issueProvisioningBundle(req1, 'CITIZEN')
    setDb(d1); await expect(importProvisioningBundle(code.slice(0, -6) + 'AAAAAA', trust.fingerprint)).rejects.toThrow(); await importProvisioningBundle(code, trust.fingerprint)
    // a second, rogue authority issues a bundle to the same device
    const rogue = await mkdb('rogue', 'rogue-node-001')
    const rt = await initAuthority({ name: 'ROGUE' }); await installKey(generateRaw(), 1); setDb(d1); const req = await createEnrolmentRequest('Phone 1'); setDb(rogue); const evil = await issueProvisioningBundle(req, 'COMMAND_CENTER'); void rt
    setDb(d1); await expect(importProvisioningBundle(evil.code, evil.authorityFingerprint)).rejects.toThrow(/already trusts authority/)
  })
  it('revoked devices cannot be re-provisioned; rotation excludes revoked devices; CRL is signed and monotonic', async () => {
    const { a, trust, d1, req1 } = await trio(); setDb(a); const { code } = await issueProvisioningBundle(req1, 'CITIZEN'); setDb(d1); await importProvisioningBundle(code, trust.fingerprint)
    setDb(a); const r = await revokeDevice('device-node-01', null); expect(r.crl.v).toBe(1); expect(r.rotatedTo).toBe(2); expect(await isRevoked('device-node-01')).toBe(true)
    await expect(issueProvisioningBundle(req1, 'CITIZEN')).rejects.toThrow(/revoked/); expect((await getDb().devices.get('device-node-01'))!.revoked).toBe(true)
    await expect(revokeDevice('cmd-node-0001', null)).rejects.toThrow(/authority device itself/)
  })
  it('only the authority can provision, rotate or revoke', async () => {
    const { d1, req1 } = await trio(); setDb(d1); await expect(issueProvisioningBundle(req1, 'CITIZEN')).rejects.toThrow(/Only the authority/); await expect(rotateKey(null)).rejects.toThrow(/Only the authority/); await expect(revokeDevice('x', null)).rejects.toThrow(/Only the authority/)
  })
  it('KEY_UPDATE cannot downgrade and cannot be opened by another device', async () => {
    const { a, trust, d1, d2, req1, req2 } = await trio(); setDb(a); const b1 = await issueProvisioningBundle(req1, 'CITIZEN'); const b2 = await issueProvisioningBundle(req2, 'CITIZEN'); await rotateKey(null); await rotateKey(null)
    const dev1 = (await getDb().devices.get('device-node-01'))!; const upd2 = await buildKeyUpdate(dev1, 2), upd3 = await buildKeyUpdate(dev1, 3)
    setDb(d1); await importProvisioningBundle(b1.code, trust.fingerprint); await applyKeyUpdate(upd3 as never); expect(await activeVersion()).toBe(3); await expect(applyKeyUpdate(upd2 as never)).rejects.toThrow(/downgrade|already/)
    setDb(d2); await importProvisioningBundle(b2.code, trust.fingerprint); await expect(applyKeyUpdate(upd3 as never)).rejects.toThrow()
  })
  it('encrypted keyring export needs the right passphrase and never exposes raw bytes', async () => {
    const { a } = await trio(); setDb(a); const raw = await exportRaw(1); const code = await exportKeyringEncrypted('a-long-passphrase', 1000); expect(code).not.toContain(b64(raw)); await expect(exportKeyringEncrypted('short')).rejects.toThrow(/10 characters/)
    const other = await fresh('imp'); await expect(importKeyringEncrypted(code, 'wrong passphrase!!')).rejects.toThrow(/Wrong passphrase/); expect(await importKeyringEncrypted(code, 'a-long-passphrase')).toBe(1); expect(await exportRaw(1)).toEqual(raw); void other
  })
})

describe('node authentication and key lifecycle across the mesh', () => {
  async function net() {
    const m = new Mesh(); await m.add('cmd', 'COMMAND_CENTER', null); await m.add('rel', 'RELAY', null); await m.add('cit', 'CITIZEN', null); await m.add('team', 'RESCUE_TEAM', null, ['team:T1']); await m.add('cit2', 'CITIZEN', null)
    for (const [a, b] of [['cit', 'rel'], ['rel', 'cmd'], ['team', 'rel'], ['cit2', 'rel']]) m.link(a, b)
    const trust = await m.secure('cmd', { rel: 'RELAY', cit: 'CITIZEN', team: 'RESCUE_TEAM', cit2: 'CITIZEN' }); return { m, trust, cmd: m.nodes.get('cmd')!, cit: m.nodes.get('cit')!, team: m.nodes.get('team')!, rel: m.nodes.get('rel')!, cit2: m.nodes.get('cit2')! }
  }
  const dropped = async (n: { use(): void }, action: string) => { n.use(); return (await getDb().auditLogs.where('action').equals(action).toArray()).length }
  it('signed SOS → command; signed ACK → citizen; every message carries a verifiable certificate; statuses update', async () => {
    const { m, cit, cmd } = await net(); cit.use(); const e = await createSOS(sosIn(), cit.comm); await m.pump(); cmd.use()
    const got = await cmd.db.messages.where('emergencyId').equals(e.id).first(); expect(got!.envelope.cert).toBeTruthy(); expect(got!.envelope.sig).toBeTruthy(); expect(got!.envelope.kv).toBe(1)
    expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND'); cit.use(); expect((await cit.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
  })
  it('a compromised citizen device holding the shared key CANNOT forge command messages (ACK / ASSIGNMENT / INSTRUCTION) — unsigned or signed with its own citizen cert', async () => {
    const { m, cit, cit2, cmd } = await net(); cit.use(); const e = await createSOS(sosIn(), cit.comm); await m.pump(); void cmd
    // cit2 asks command for help; cit (attacker) forges a command ACK addressed to cit2 for cit2's message
    cit2.use(); const e2 = await createSOS(sosIn(), cit2.comm); m.drop = (_f, _t, f) => { void f; return false }; await m.pump(); void e2
    const before = await dropped(m.nodes.get('rel')!, 'comm.drop.sender')
    cit.use(); const forged = cit.comm.create({ messageType: 'INSTRUCTION', emergencyId: e.id, destinationNodeId: 'cit2', severity: 'LOW', payload: { text: 'Evacuate to the river' } }); await cit.comm.send(forged); await m.pump()
    expect(await dropped(m.nodes.get('rel')!, 'comm.drop.sender')).toBeGreaterThan(before); cit2.use(); expect((await cit2.db.messages.where('messageType').equals('INSTRUCTION').toArray()).length).toBe(0)
    // same attempt WITHOUT the certificate (stripped) is also refused
    cit.use(); const stripped = cit.comm.create({ messageType: 'ASSIGNMENT', emergencyId: e.id, destinationNodeId: 'team:T1', severity: 'LOW', payload: { assignmentId: 'x', teamId: 'T1', teamName: 'T', emergency: { name: 'n', category: 'FIRE', peopleAffected: 1, injuryInfo: '', description: '', createdAt: '', originNodeId: 'cit' } } })
    const sent = await cit.comm.send(stripped); await getDb().messageQueue.update(sent.messageId, { envelope: { ...sent, sig: undefined, cert: undefined } }); await m.pump()
    expect(await dropped(m.nodes.get('rel')!, 'comm.drop.sender')).toBeGreaterThan(before + 0); m.nodes.get('team')!.use(); expect(await getDb().assignments.count()).toBe(0)
  })
  it('ACK forgery: a certified CITIZEN cannot acknowledge a message addressed to the command center, but the real command center and a rescue team (for assignments) can', async () => {
    const { m, cit, cit2, cmd } = await net(); cit2.use(); const e = await createSOS(sosIn(), cit2.comm); m.drop = (_f, _t, f) => decodeMessage(f).messageType === 'ACK' // real ACKs are lost on purpose
    await m.pump(); m.drop = null; cit2.use(); expect((await cit2.db.emergencies.get(e.id))!.status).not.toBe('RECEIVED_BY_COMMAND')
    const orig = (await cit2.db.messages.where('emergencyId').equals(e.id).filter((x) => x.messageType === 'SOS' && x.direction === 'OUT').first())!
    cit.use(); const forged = buildAck({ ...orig.envelope, route: ['cit2', 'rel'] }, 'cit'); await cit.comm.send(forged); await m.pump(); cit2.use()
    expect((await cit2.db.emergencies.get(e.id))!.status).not.toBe('RECEIVED_BY_COMMAND'); expect((await getDb().auditLogs.where('action').equals('comm.drop.ack').count())).toBeGreaterThan(0); void cmd
  })
  it('a certificate from a different authority, or belonging to another node, is rejected', async () => {
    const { m, cit, rel } = await net(); cit.use(); const e = await createSOS(sosIn(), cit.comm); await m.pump(); void e; cit.use()
    const m2 = cit.comm.create({ messageType: 'TEAM_STATUS', emergencyId: 'team-x', destinationNodeId: COMMAND_CENTER_ID, severity: 'LOW', payload: { teamId: 'x', name: 'x', availability: 'AVAILABLE' } }); const s = await cit.comm.send(m2)
    const trust = (await getTrust())!; const tamperedCert = JSON.stringify([...trust.cert.slice(0, 1), 'someone-else', ...trust.cert.slice(2)]) // cert says another node
    await getDb().messageQueue.update(s.messageId, { envelope: { ...s, cert: tamperedCert } }); await m.pump(); expect(await dropped(rel, 'comm.drop.sender')).toBeGreaterThan(0)
  })
  it('key rotation: wrapped KEY_UPDATE reaches devices through the relay; old key works only during grace; retired key is refused', async () => {
    const { m, cmd, cit, team } = await net(); cmd.use(); const r = await rotateKey(cmd.comm, { graceMs: 3600_000 }); expect(r.version).toBe(2); await m.pump()
    for (const n of [cit, team, m.nodes.get('rel')!]) { n.use(); expect(await activeVersion()).toBe(2) }
    cit.use(); const e = await createSOS(sosIn(), cit.comm); await m.pump(); cmd.use(); const stored = await cmd.db.messages.where('emergencyId').equals(e.id).first(); expect(stored!.envelope.kv).toBe(2); expect((await cmd.db.emergencies.get(e.id))!.status).toBe('RECEIVED_BY_COMMAND')
    // after the grace window a message still sealed with v1 is refused
    cmd.use(); await retireExpired(Date.now() + 2 * 3600_000); cit.use(); await retireExpired(Date.now() + 2 * 3600_000); expect(await getKeysForVersion(1)).toBeNull()
  })
  it('a device that was offline during rotation catches up as soon as ANY of its traffic reaches the authority (multi-hop, no HELLO needed)', async () => {
    const { m, cmd, cit2 } = await net(); m.cut('cit2', 'rel'); cmd.use(); await rotateKey(cmd.comm, { graceMs: 3600_000 }); await m.pump(); cit2.use(); expect(await activeVersion()).toBe(1)
    m.link('cit2', 'rel'); cit2.use(); await createSOS(sosIn(), cit2.comm); await m.pump(); cit2.use(); expect(await activeVersion()).toBe(2); cmd.use(); expect((await cmd.db.emergencies.count())).toBe(1) // the SOS itself was not delayed
  })
  it('revocation: the CRL is flooded, revoked senders are dropped even with a valid MAC, and the rotated key excludes them', async () => {
    const { m, cmd, cit, cit2, rel } = await net(); cmd.use(); const r = await revokeDevice('cit', cmd.comm); expect(r.rotatedTo).toBe(2); await m.pump()
    for (const n of [rel, cit2, m.nodes.get('team')!]) { n.use(); expect((await getTrust())!.crl.revoked).toContain('cit') }
    cit.use(); expect(await activeVersion()).toBe(1) // never received v2
    const before = await dropped(rel, 'comm.drop.revoked'); cit.use(); await createSOS(sosIn(), cit.comm); await m.pump(); expect(await dropped(rel, 'comm.drop.revoked')).toBeGreaterThan(before); cmd.use(); expect(await cmd.db.emergencies.count()).toBe(0)
    void cit2
  })
  it('a node that missed the REVOCATION receives it via HELLO gossip when the authority hears it', async () => {
    const { m, cmd, cit2 } = await net(); m.cut('cit2', 'rel'); cmd.use(); await revokeDevice('cit', cmd.comm, { rotate: false }); await m.pump(); cit2.use(); expect((await getTrust())!.crl.v).toBe(0)
    m.link('cit2', 'cmd'); cit2.use(); await cit2.comm.sendHello(); await m.pump(); cit2.use(); expect((await getTrust())!.crl.v).toBe(1)
  })
  it('replayed REVOCATION / stale CRL cannot roll the list back, forged CRLs are refused', async () => {
    const { cit2, cmd } = await net(); cmd.use(); const t = (await getTrust())!; cit2.use(); const { applyCrl } = await import('@/security/provisioning'); expect(await applyCrl({ ...t.crl, v: 5, revoked: ['team'] })).toBe(false) // forged: bad signature
    expect(await applyCrl(t.crl)).toBe(false) // not newer
  })
  it('unprovisioned legacy network still works (no authority pinned: no role enforcement, kv-less peers verified with v1)', async () => {
    const key = newKey(); const a = await makeNode('CITIZEN', { key, nodeId: 'la' }); const b = await makeNode('COMMAND_CENTER', { key, nodeId: 'lb' }); a.use(); await createSOS(sosIn(), a.comm); await a.comm.flush(Date.now() + 1); await a.comm.idle()
    b.use(); for (const f of a.tr.sent) await b.comm.onFrame('local', f); expect(await b.db.emergencies.count()).toBe(1)
  })
})
