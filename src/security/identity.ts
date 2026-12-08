/**
 * Node identity & trust (offline PKI).
 *  - Every device owns two NON-EXTRACTABLE P-256 key pairs: ECDSA (sign) and ECDH (key agreement).
 *  - One command-center device is the *authority*: it signs device certificates and revocation lists.
 *  - Devices pin the authority's public keys at provisioning (verified by a fingerprint a human compares) and verify every
 *    certificate/CRL against that pin — no network, no CA hierarchy, no third party.
 */
import { ksGet, ksPut, ksDelete } from './vault'
import { getDb } from '@/database/db'
import { audit } from '@/database/audit'
import { getSetting, setSetting } from '@/database/settings'
import { uid } from '@/utils/id'
import { b64, unb64, te, bs } from '@/utils/b64'
import { assertCan } from './authz'

export type CertRole = 'COMMAND_CENTER' | 'RESCUE_TEAM' | 'CITIZEN' | 'RELAY'
/** [version, nodeId, role, signPub, ecdhPub, issuedAtSec, expiresAtSec, authorityId, signature] */
export type Cert = [1, string, CertRole, string, string, number, number, string, string]
export interface Crl { v: number; revoked: string[]; t: number; k: string; sg: string }
export interface Trust { authoritySignPub: string; authorityEcdhPub: string; fingerprint: string; cert: Cert; crl: Crl; pinnedAt: number }
export interface DeviceRecord { nodeId: string; name: string; role: CertRole; signPub: string; ecdhPub: string; issuedAt: number; expiresAt: number; revoked: boolean; revokedAt?: number; lastKeyVersion?: number }
interface KeyPairs { sign: CryptoKeyPair; ecdh: CryptoKeyPair; signPub: string; ecdhPub: string; createdAt: number }
export const CERT_LIFETIME_S = 365 * 86400
export const ECDSA = { name: 'ECDSA', hash: 'SHA-256' } as const

export async function getNodeId(): Promise<string> {
  let id = await getSetting<string | null>('node.id', null)
  if (!id) { id = uid('node'); await setSetting('node.id', id) }
  return id
}
async function genPairs(): Promise<KeyPairs> {
  const sign = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify'])
  const ecdh = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  return { sign, ecdh, signPub: b64(new Uint8Array(await crypto.subtle.exportKey('raw', sign.publicKey))), ecdhPub: b64(new Uint8Array(await crypto.subtle.exportKey('raw', ecdh.publicKey))), createdAt: Date.now() }
}
export async function getIdentity(create = true): Promise<KeyPairs | null> {
  const ex = await ksGet<KeyPairs>('identity'); if (ex || !create) return ex ?? null
  const k = await genPairs(); await ksPut('identity', k); await audit('identity.create'); return k
}
export const importSignPub = (raw: string) => crypto.subtle.importKey('raw', bs(unb64(raw)), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify'])
export const importEcdhPub = (raw: string) => crypto.subtle.importKey('raw', bs(unb64(raw)), { name: 'ECDH', namedCurve: 'P-256' }, true, [])
export async function fingerprintKeys(signPub: string, ecdhPub: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', bs(te.encode(`${signPub}|${ecdhPub}`)))).slice(0, 8)
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('').match(/.{4}/g)!.join('-')
}
export const normFingerprint = (s: string) => s.toLowerCase().replace(/[^0-9a-f]/g, '')

/* ---- certificates ---- */
const certBody = (c: Cert | Omit<Cert, 8>) => te.encode(JSON.stringify(c.slice(0, 8)))
async function authorityId(signPub: string, ecdhPub: string) { return normFingerprint(await fingerprintKeys(signPub, ecdhPub)).slice(0, 8) }
export async function issueCert(authority: KeyPairs, a: { nodeId: string; role: CertRole; signPub: string; ecdhPub: string }, now = Date.now()): Promise<Cert> {
  const body = [1, a.nodeId, a.role, a.signPub, a.ecdhPub, Math.floor(now / 1000), Math.floor(now / 1000) + CERT_LIFETIME_S, await authorityId(authority.signPub, authority.ecdhPub)] as const
  const sg = b64(new Uint8Array(await crypto.subtle.sign(ECDSA, authority.sign.privateKey, bs(certBody(body as unknown as Cert)))))
  return [...body, sg] as unknown as Cert
}
export type CertCheck = { ok: true; cert: Cert } | { ok: false; reason: string }
export async function verifyCert(cert: Cert, trust: Pick<Trust, 'authoritySignPub' | 'authorityEcdhPub' | 'crl'>, now = Date.now()): Promise<CertCheck> {
  try {
    if (!Array.isArray(cert) || cert.length !== 9 || cert[0] !== 1) return { ok: false, reason: 'malformed certificate' }
    if (cert[7] !== (await authorityId(trust.authoritySignPub, trust.authorityEcdhPub))) return { ok: false, reason: 'issued by a different authority' }
    if (!(await crypto.subtle.verify(ECDSA, await importSignPub(trust.authoritySignPub), bs(unb64(cert[8])), bs(certBody(cert))))) return { ok: false, reason: 'bad certificate signature' }
    if (now / 1000 > cert[6] || now / 1000 < cert[5] - 600) return { ok: false, reason: 'certificate expired or not yet valid' }
    if (trust.crl.revoked.includes(cert[1])) return { ok: false, reason: 'device revoked' }
    return { ok: true, cert }
  } catch { return { ok: false, reason: 'certificate check failed' } }
}

/* ---- CRL ---- */
const crlBody = (c: Pick<Crl, 'v' | 'revoked' | 't' | 'k'>) => te.encode(JSON.stringify(['crl', c.v, [...c.revoked].sort(), c.t, c.k]))
export async function signCrl(authority: KeyPairs, v: number, revoked: string[], now = Date.now()): Promise<Crl> {
  const c = { v, revoked: [...new Set(revoked)].sort(), t: Math.floor(now / 1000), k: await authorityId(authority.signPub, authority.ecdhPub) }
  return { ...c, sg: b64(new Uint8Array(await crypto.subtle.sign(ECDSA, authority.sign.privateKey, bs(crlBody(c))))) }
}
export async function verifyCrl(crl: Crl, authoritySignPub: string): Promise<boolean> {
  try { return await crypto.subtle.verify(ECDSA, await importSignPub(authoritySignPub), bs(unb64(crl.sg)), bs(crlBody(crl))) } catch { return false }
}

/* ---- trust record / authority ---- */
export const getTrust = () => ksGet<Trust>('trust')
export const setTrust = (t: Trust) => ksPut('trust', t)
export async function isPinned() { return !!(await getTrust()) }
export const getAuthority = () => ksGet<KeyPairs>('authority')
export async function clearTrust() { await ksDelete('trust'); await ksDelete('authority'); await audit('trust.clear') }

/** Make THIS device the trust root (first command center). Creates authority keys, a node identity and its own certificate. */
export async function initAuthority(opts: { name: string }): Promise<Trust> {
  await assertCan('network.manage')
  if (await getTrust()) throw new Error('This device already has a trust configuration')
  const authority = await genPairs(); await ksPut('authority', authority)
  const id = await getIdentity(true) as KeyPairs; const nodeId = await getNodeId()
  const cert = await issueCert(authority, { nodeId, role: 'COMMAND_CENTER', signPub: id.signPub, ecdhPub: id.ecdhPub })
  const crl = await signCrl(authority, 0, [])
  const trust: Trust = { authoritySignPub: authority.signPub, authorityEcdhPub: authority.ecdhPub, fingerprint: await fingerprintKeys(authority.signPub, authority.ecdhPub), cert, crl, pinnedAt: Date.now() }
  await setTrust(trust); await getDb().devices.put({ nodeId, name: opts.name, role: 'COMMAND_CENTER', signPub: id.signPub, ecdhPub: id.ecdhPub, issuedAt: cert[5], expiresAt: cert[6], revoked: false })
  await audit('authority.init', { detail: trust.fingerprint }); return trust
}

/* ---- message signing / sender authentication ---- */
export async function signBytes(data: Uint8Array): Promise<string | null> {
  const id = await getIdentity(false); const t = await getTrust(); if (!id || !t) return null
  return b64(new Uint8Array(await crypto.subtle.sign(ECDSA, id.sign.privateKey, bs(data))))
}
export type SenderAuth = { state: 'NONE' } | { state: 'INVALID'; reason: string } | { state: 'VALID'; nodeId: string; role: CertRole }
export async function authenticateSender(m: { sourceNodeId: string; sig?: string; cert?: string }, canonical: Uint8Array, now = Date.now()): Promise<SenderAuth> {
  if (!m.sig && !m.cert) return { state: 'NONE' }
  const t = await getTrust(); if (!t) return { state: 'NONE' } // cannot judge without a pinned authority
  if (!m.sig || !m.cert) return { state: 'INVALID', reason: 'signature and certificate must come together' }
  let cert: Cert; try { cert = JSON.parse(m.cert) } catch { return { state: 'INVALID', reason: 'unreadable certificate' } }
  const c = await verifyCert(cert, t, now); if (!c.ok) return { state: 'INVALID', reason: c.reason }
  if (cert[1] !== m.sourceNodeId) return { state: 'INVALID', reason: 'certificate belongs to a different node' }
  try { if (!(await crypto.subtle.verify(ECDSA, await importSignPub(cert[3]), bs(unb64(m.sig)), bs(canonical)))) return { state: 'INVALID', reason: 'bad signature' } } catch { return { state: 'INVALID', reason: 'bad signature' } }
  return { state: 'VALID', nodeId: cert[1], role: cert[2] }
}
/** Which sender roles may originate each message type once an authority is pinned. `null` = anyone. */
export const SENDER_POLICY: Record<string, CertRole[] | 'ANY_CERT' | null> = {
  SOS: null, HELLO: null,
  RELAY_NOTICE: 'ANY_CERT',
  // ACKs may come from ANY certified node (rescue teams ACK assignments, citizens ACK instructions): WHO may acknowledge WHAT is enforced per message by ackAllowed() using the certified role
  ACK: 'ANY_CERT', ASSIGNMENT: ['COMMAND_CENTER'], INSTRUCTION: ['COMMAND_CENTER'], STATUS_UPDATE: ['COMMAND_CENTER'], REVOCATION: 'ANY_CERT' /* payload is self-authenticating (authority-signed CRL, monotonic): any certified node may carry it, e.g. to tell a returning revoked device */, KEY_UPDATE: ['COMMAND_CENTER'],
  HAZARD: ['COMMAND_CENTER'], SHELTER_STATUS: ['RESCUE_TEAM', 'COMMAND_CENTER'], SOS_AUDIO: null /* from whoever may send an SOS; the receiver also checks it matches that SOS's sender */,
  ASSIGNMENT_RESPONSE: ['RESCUE_TEAM', 'COMMAND_CENTER'], RESCUE_UPDATE: ['RESCUE_TEAM', 'COMMAND_CENTER'], TEAM_STATUS: ['RESCUE_TEAM', 'COMMAND_CENTER'],
}
export function senderAllowed(type: string, auth: SenderAuth, pinned: boolean): boolean {
  if (!pinned) return auth.state !== 'INVALID' // legacy/unprovisioned device: nothing to enforce
  if (auth.state === 'INVALID') return false
  const rule = SENDER_POLICY[type]
  if (rule === null) return true
  if (rule === undefined) return false // unknown message types are never allowed once an authority is pinned
  if (rule === 'ANY_CERT') return auth.state === 'VALID'
  return auth.state === 'VALID' && rule.includes(auth.role)
}
let crlCache: { name: string; v: number; set: Set<string> } | null = null
export async function isRevoked(nodeId: string): Promise<boolean> {
  const t = await getTrust(); if (!t) return false
  if (!crlCache || crlCache.name !== getDb().name || crlCache.v !== t.crl.v) crlCache = { name: getDb().name, v: t.crl.v, set: new Set(t.crl.revoked) }
  return crlCache.set.has(nodeId)
}
export const _resetIdentityCache = () => { crlCache = null }
