/**
 * Offline device provisioning, key rotation and revocation.
 *
 * Enrolment (in person / any untrusted channel):
 *   new device  --RLE1 request (public keys only)-->  command center
 *   command     --RLP1 bundle-->                       new device
 * The bundle (certificate + authority public keys + current key versions + CRL) is encrypted to the device's ECDH public key with an
 * ephemeral-static ECDH → HKDF → AES-256-GCM construction, so it can travel over QR, chat or paper without exposing the keys.
 * Authenticity comes from the authority fingerprint the human operator reads aloud and the device owner confirms on import.
 */
import { getDb } from '@/database/db'
import { audit } from '@/database/audit'
import { b64, unb64, b64url, unb64url, te, td, bs } from '@/utils/b64'
import { z } from 'zod'
import { assertCan } from './authz'
import { adoptTeam } from '@/services/auth'
import { ksGet, ksPut, ksDelete } from './vault'
import { setSetting } from '@/database/settings'
import { uid } from '@/utils/id'
import { exportRaw, installKey, listKeyRecords, activeVersion, acceptableVersions, generateRaw, clearKeyring } from './keyring'
import { getAuthority, getIdentity, getNodeId, getTrust, setTrust, clearTrust, issueCert, signCrl, verifyCrl, verifyCert, fingerprintKeys, normFingerprint, importEcdhPub, type Cert, type CertRole, type Crl, type Trust, type DeviceRecord } from './identity'

const hkdfAes = async (bits: ArrayBuffer, info: string) => crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bs(te.encode('rescuelink-prov')), info: bs(te.encode(info)) }, await crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
export interface EcdhWrapped { epk: string; iv: string; ct: string }
export async function wrapForDevice(plain: Uint8Array, devEcdhPub: string, info: string): Promise<EcdhWrapped> {
  const eph = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importEcdhPub(devEcdhPub) }, eph.privateKey, 256)
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bs(iv), additionalData: bs(te.encode(info)) }, await hkdfAes(bits, info), bs(plain)))
  return { epk: b64(new Uint8Array(await crypto.subtle.exportKey('raw', eph.publicKey))), iv: b64(iv), ct: b64(ct) }
}
export async function unwrapForSelf(w: EcdhWrapped, info: string): Promise<Uint8Array> {
  const id = await getIdentity(false); if (!id) throw new Error('This device has no identity')
  const bits = await crypto.subtle.deriveBits({ name: 'ECDH', public: await importEcdhPub(w.epk) }, id.ecdh.privateKey, 256)
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(unb64(w.iv)), additionalData: bs(te.encode(info)) }, await hkdfAes(bits, info), bs(unb64(w.ct))))
}

/* ---- 1. enrolment request (new device) ---- */
const reqSchema = z.object({ v: z.literal(1), n: z.string().min(1).max(64), name: z.string().min(1).max(60), sp: z.string().length(88), ep: z.string().length(88) })
export async function createEnrolmentRequest(name: string): Promise<string> {
  const id = (await getIdentity(true))!
  return 'RLE1-' + b64url(te.encode(JSON.stringify({ v: 1, n: await getNodeId(), name: name.slice(0, 60), sp: id.signPub, ep: id.ecdhPub })))
}
export function parseEnrolmentRequest(code: string) {
  const m = /^RLE1-([A-Za-z0-9_-]+)$/.exec(code.trim()); if (!m) throw new Error('Not an enrolment request (expected RLE1-…)')
  let o: unknown; try { o = JSON.parse(td.decode(unb64url(m[1]))) } catch { throw new Error('Enrolment request is corrupted') }
  const r = reqSchema.safeParse(o); if (!r.success) throw new Error('Enrolment request is malformed'); return r.data
}
export const deviceFingerprint = (r: { sp: string; ep: string }) => fingerprintKeys(r.sp, r.ep)

/* ---- 2. issue bundle (authority) ---- */
export interface BundlePayload { cert: Cert; aSp: string; aEp: string; keys: { v: number; raw: string }[]; crl: Crl; team?: { id: string; name: string; leaderName: string } }
export async function issueProvisioningBundle(requestCode: string, role: CertRole, opts: { teamId?: string } = {}): Promise<{ code: string; device: DeviceRecord; authorityFingerprint: string }> {
  await assertCan('network.manage')
  const authority = await getAuthority(); const trust = await getTrust(); if (!authority || !trust) throw new Error('Only the authority command center can provision devices')
  const req = parseEnrolmentRequest(requestCode)
  // revocation is decided by the signed CRL (keystore — never restored from a backup), NOT by the restorable devices table
  const existing = await getDb().devices.get(req.n); if (existing?.revoked || trust.crl.revoked.includes(req.n)) throw new Error('This device was revoked and cannot be re-provisioned (enrol a new identity)')
  const cert = await issueCert(authority, { nodeId: req.n, role, signPub: req.sp, ecdhPub: req.ep })
  const versions = await acceptableVersions()
  const t = role === 'RESCUE_TEAM' && opts.teamId ? await getDb().rescueTeams.get(opts.teamId) : undefined
  if (role === 'RESCUE_TEAM' && opts.teamId && !t) throw new Error('Unknown team')
  const payload: BundlePayload = { cert, aSp: authority.signPub, aEp: authority.ecdhPub, keys: await Promise.all(versions.sort((a, b) => a - b).map(async (v) => ({ v, raw: b64(await exportRaw(v)) }))), crl: trust.crl, ...(t ? { team: { id: t.id, name: t.name, leaderName: t.leaderName } } : {}) }
  const w = await wrapForDevice(te.encode(JSON.stringify(payload)), req.ep, `rl-bundle-v1|${req.n}`)
  const device: DeviceRecord = { nodeId: req.n, name: req.name, role, signPub: req.sp, ecdhPub: req.ep, issuedAt: cert[5], expiresAt: cert[6], revoked: false, lastKeyVersion: Math.max(...versions) }
  await getDb().devices.put(device); await audit('device.provision', { target: req.n, detail: `${role} ${req.name}` })
  return { code: 'RLP1-' + b64url(te.encode(JSON.stringify({ v: 1, ...w }))), device, authorityFingerprint: trust.fingerprint }
}

/* ---- 3. import bundle (new device) ---- */
export async function importProvisioningBundle(code: string, confirmedFingerprint: string, opts: { replaceTrust?: boolean } = {}) {
  const m = /^RLP1-([A-Za-z0-9_-]+)$/.exec(code.trim()); if (!m) throw new Error('Not a provisioning bundle (expected RLP1-…)')
  let w: EcdhWrapped; try { w = JSON.parse(td.decode(unb64url(m[1]))) } catch { throw new Error('Provisioning bundle is corrupted') }
  if (await isSelfRevoked()) throw new Error('This device was REVOKED by the authority. It cannot be re-provisioned: use "Re-enrol this device as new" to create a fresh identity, then ask the command center for a new bundle.')
  const nodeId = await getNodeId(); let payload: BundlePayload
  try { payload = JSON.parse(td.decode(await unwrapForSelf(w, `rl-bundle-v1|${nodeId}`))) } catch { throw new Error('This bundle was not issued for this device (or was altered)') }
  const fp = await fingerprintKeys(payload.aSp, payload.aEp)
  if (normFingerprint(confirmedFingerprint) !== normFingerprint(fp)) throw new Error(`Authority fingerprint mismatch. The bundle's authority is ${fp}. Confirm it with the command center before importing.`)
  const existing = await getTrust(); if (existing && existing.fingerprint !== fp && !opts.replaceTrust) throw new Error(`This device already trusts authority ${existing.fingerprint}. Refusing to switch silently.`)
  const id = (await getIdentity(false))!
  const c = await verifyCert(payload.cert, { authoritySignPub: payload.aSp, authorityEcdhPub: payload.aEp, crl: payload.crl })
  if (!c.ok) throw new Error(`Certificate rejected: ${c.reason}`)
  if (payload.cert[1] !== nodeId || payload.cert[3] !== id.signPub || payload.cert[4] !== id.ecdhPub) throw new Error('Certificate does not match this device identity')
  if (!(await verifyCrl(payload.crl, payload.aSp))) throw new Error('Revocation list signature invalid')
  if (existing && opts.replaceTrust) await clearKeyring()
  for (const k of payload.keys.sort((a, b) => a.v - b.v)) { if (!(await listKeyRecords()).some((r) => r.version === k.v)) await installKey(unb64(k.raw), k.v) }
  await setTrust({ authoritySignPub: payload.aSp, authorityEcdhPub: payload.aEp, fingerprint: fp, cert: payload.cert, crl: payload.crl, pinnedAt: Date.now() })
  if (payload.team) await adoptTeam(payload.team)
  await audit('device.provisioned', { detail: `${payload.cert[2]} authority ${fp} key v${await activeVersion()}` })
  return { role: payload.cert[2], fingerprint: fp, keyVersion: await activeVersion() }
}

/* ---- 4. rotation (authority) ---- */
export interface Sender { send(m: never, opts?: { keyVersion?: number }): Promise<unknown>; create(p: never): never }
type Comm = { send: (m: any, o?: { keyVersion?: number }) => Promise<unknown>; create: (p: any) => any }
export async function buildKeyUpdate(device: DeviceRecord, version: number, graceMs?: number) {
  return { version, ...(graceMs ? { graceMs } : {}), w: await wrapForDevice(await exportRaw(version), device.ecdhPub, `rl-keyupd-v1|${device.nodeId}|${version}`) }
}
/** Generate version N+1, make it active here, and queue a wrapped KEY_UPDATE for every non-revoked device (sealed with the OLD key they still hold). */
export async function rotateKey(comm: Comm | null, opts: { graceMs?: number; excludeNodeIds?: string[] } = {}) {
  await assertCan('network.manage')
  const trust = await getTrust(); if (!trust || !(await getAuthority())) throw new Error('Only the authority command center can rotate keys')
  const prev = (await activeVersion()) ?? 0; const version = prev + 1
  await installKey(generateRaw(), version, { graceMs: opts.graceMs })
  const me = await getNodeId(); let sent = 0
  for (const d of await getDb().devices.toArray()) {
    await getDb().devices.update(d.nodeId, { lastKeyVersion: d.nodeId === me ? version : d.lastKeyVersion })
    if (d.revoked || d.nodeId === me || opts.excludeNodeIds?.includes(d.nodeId) || !comm) continue
    await comm.send(comm.create({ messageType: 'KEY_UPDATE', emergencyId: `key-${version}`, destinationNodeId: d.nodeId, severity: 'HIGH', payload: await buildKeyUpdate(d, version, opts.graceMs) }), { keyVersion: prev || undefined }); sent++
  }
  await audit('key.rotate', { detail: `v${version}, ${sent} update(s) queued` }); return { version, sent }
}
/** Receiving side: install the wrapped key. Command-signed + downgrade-proof; the manager enforces the command-role policy first. */
export async function applyKeyUpdate(payload: { version: number; graceMs?: number; w: EcdhWrapped }) {
  const nodeId = await getNodeId(); const raw = await unwrapForSelf(payload.w, `rl-keyupd-v1|${nodeId}|${payload.version}`)
  await installKey(raw, payload.version, { graceMs: payload.graceMs }); await audit('key.rotated', { detail: `now at v${payload.version}` }); return payload.version
}

/* ---- 5. revocation (authority) ---- */
export async function revokeDevice(nodeId: string, comm: Comm | null, opts: { rotate?: boolean } = {}) {
  await assertCan('network.manage')
  const authority = await getAuthority(); const trust = await getTrust(); if (!authority || !trust) throw new Error('Only the authority command center can revoke devices')
  if (nodeId === (await getNodeId())) throw new Error('Refusing to revoke the authority device itself')
  const d = await getDb().devices.get(nodeId); if (!d) throw new Error('Unknown device')
  await getDb().devices.update(nodeId, { revoked: true, revokedAt: Date.now() })
  const crl = await signCrl(authority, trust.crl.v + 1, [...trust.crl.revoked, nodeId]); await setTrust({ ...trust, crl })
  await audit('device.revoke', { target: nodeId, detail: `crl v${crl.v}` })
  if (comm) await comm.send(comm.create({ messageType: 'REVOCATION', emergencyId: `crl-${crl.v}`, destinationNodeId: '*', severity: 'CRITICAL', payload: { crl } }))
  const rotated = opts.rotate === false ? null : await rotateKey(comm, { excludeNodeIds: [nodeId] })
  return { crl, rotatedTo: rotated?.version ?? null }
}
export async function applyCrl(crl: Crl): Promise<boolean> {
  const t = await getTrust(); if (!t || crl.v <= t.crl.v) return false
  if (!(await verifyCrl(crl, t.authoritySignPub))) { await audit('crl.reject', { detail: `v${crl.v} bad signature` }); return false }
  await setTrust({ ...t, crl }); await audit('crl.apply', { detail: `v${crl.v}, ${crl.revoked.length} revoked` })
  if (crl.revoked.includes(await getNodeId())) { await ksPut('revoked.self', { at: Date.now(), crl: crl.v }); await audit('device.self.revoked', { detail: `crl v${crl.v}` }) } // this device learns it was revoked
  return true
}

/* ---- encrypted key export / import (command backup of the keyring) ---- */
export async function exportKeyringEncrypted(passphrase: string, iterations = 310_000): Promise<string> {
  await assertCan('network.manage')
  if (passphrase.length < 10) throw new Error('Key export passphrase must be at least 10 characters')
  const keys = await Promise.all((await listKeyRecords()).filter((r) => r.status === 'ACTIVE' || r.status === 'PREVIOUS').map(async (r) => ({ v: r.version, raw: b64(await exportRaw(r.version)) })))
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bs(salt), iterations }, await crypto.subtle.importKey('raw', bs(te.encode(passphrase)), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bs(iv) }, k, bs(te.encode(JSON.stringify(keys)))))
  await audit('key.export'); return 'RLK2-' + b64url(te.encode(JSON.stringify({ i: iterations, s: b64(salt), iv: b64(iv), ct: b64(ct) })))
}
export async function importKeyringEncrypted(code: string, passphrase: string) {
  const m = /^RLK2-([A-Za-z0-9_-]+)$/.exec(code.trim()); if (!m) throw new Error('Not an encrypted key export (expected RLK2-…)')
  try {
    const o = JSON.parse(td.decode(unb64url(m[1]))); const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: bs(unb64(o.s)), iterations: o.i }, await crypto.subtle.importKey('raw', bs(te.encode(passphrase)), 'PBKDF2', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['decrypt'])
    const keys = JSON.parse(td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(unb64(o.iv)) }, k, bs(unb64(o.ct))))) as { v: number; raw: string }[]
    for (const x of keys.sort((a, b) => a.v - b.v)) if (!(await listKeyRecords()).some((r) => r.version === x.v)) await installKey(unb64(x.raw), x.v)
    await audit('key.import'); return keys.length
  } catch { throw new Error('Wrong passphrase or corrupted key export') }
}

export const isSelfRevoked = async () => !!(await ksGet('revoked.self'))
/**
 * Lost / revoked / compromised device recovery: forget identity, trust and keys and become a NEW node (new id). The old identity stays revoked;
 * the command center must provision the new one in person. Local emergency data is kept.
 */
export async function resetDeviceIdentity() {
  await ksDelete('identity'); await ksDelete('revoked.self'); await clearTrust(); await clearKeyring()
  const id = uid('node'); await setSetting('node.id', id); await audit('device.identity.reset', { detail: id }); return id
}
