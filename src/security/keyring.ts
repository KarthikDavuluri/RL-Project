/** Versioned network keyring. Raw key bytes exist only transiently in memory; at rest they are vault-wrapped (see vault.ts). */
import { ksGet, ksPut, ksDelete, wrapSecret, unwrapSecret, type Wrapped } from './vault'
import { getDb } from '@/database/db'
import { audit } from '@/database/audit'
import { b64, te, bs } from '@/utils/b64'

export type KeyStatus = 'ACTIVE' | 'PREVIOUS' | 'RETIRED' | 'REVOKED'
export interface KeyRecord { version: number; status: KeyStatus; wrapped: Wrapped; createdAt: number; retireAt?: number; fingerprint: string }
export interface NetworkKeys { macKey: CryptoKey; encKey: CryptoKey; keyId: string; version: number }
export const DEFAULT_GRACE_MS = 24 * 3600_000
const KR = 'keyring.records'
const aad = (v: number) => `rl-netkey-v${v}`
const cache = new Map<string, NetworkKeys>()

export async function derive(raw: Uint8Array, version = 1): Promise<NetworkKeys> {
  const base = await crypto.subtle.importKey('raw', bs(raw), 'HKDF', false, ['deriveKey'])
  const salt = te.encode('rescuelink-v1')
  const macKey = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bs(salt), info: bs(te.encode('mac')) }, base, { name: 'HMAC', hash: 'SHA-256', length: 256 }, false, ['sign', 'verify'])
  const encKey = await crypto.subtle.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt: bs(salt), info: bs(te.encode('enc')) }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return { macKey, encKey, keyId: await fingerprintOf(raw), version }
}
export async function fingerprintOf(raw: Uint8Array) {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bs(raw))).slice(0, 4), (b) => b.toString(16).padStart(2, '0')).join('')
}
export const listKeyRecords = async (): Promise<KeyRecord[]> => (await ksGet<KeyRecord[]>(KR)) ?? []
const save = (r: KeyRecord[]) => ksPut(KR, r)
const ckey = (r: KeyRecord) => `${getDb().name}:${r.version}:${r.createdAt}`

/** Install (or replace) a key version. The newest version becomes ACTIVE; the former ACTIVE becomes PREVIOUS with a grace deadline. */
export async function installKey(raw: Uint8Array, version: number, opts: { graceMs?: number; now?: number } = {}): Promise<KeyRecord> {
  if (raw.length !== 32) throw new Error('Network key must be 256 bits')
  const now = opts.now ?? Date.now(); const recs = await listKeyRecords()
  if (recs.some((r) => r.version === version && r.status !== 'RETIRED')) throw new Error(`Key version ${version} is already installed`)
  const maxV = Math.max(0, ...recs.map((r) => r.version)); if (version < maxV) throw new Error(`Refusing to install key version ${version}: version ${maxV} is already known (downgrade)`)
  const rec: KeyRecord = { version, status: 'ACTIVE', wrapped: await wrapSecret(raw, aad(version)), createdAt: now, fingerprint: await fingerprintOf(raw) }
  for (const r of recs) if (r.status === 'ACTIVE') { r.status = 'PREVIOUS'; r.retireAt = now + (opts.graceMs ?? DEFAULT_GRACE_MS) }
  await save([...recs.filter((r) => r.version !== version), rec]); await audit('key.install', { detail: `v${version} ${rec.fingerprint}` })
  return rec
}
export async function retireExpired(now = Date.now()): Promise<number> {
  const recs = await listKeyRecords(); let n = 0
  for (const r of recs) if (r.status === 'PREVIOUS' && r.retireAt !== undefined && r.retireAt <= now) { r.status = 'RETIRED'; n++ }
  if (n) { await save(recs); await audit('key.retire', { detail: `${n} version(s)` }) }
  return n
}
export async function revokeVersion(version: number) {
  const recs = await listKeyRecords(); const r = recs.find((x) => x.version === version); if (!r) return
  r.status = 'REVOKED'; await save(recs); await audit('key.revoke', { detail: `v${version}` })
}
export async function activeVersion(): Promise<number | null> { return (await listKeyRecords()).find((r) => r.status === 'ACTIVE')?.version ?? null }
async function keysOf(r: KeyRecord): Promise<NetworkKeys> {
  const k = ckey(r); const hit = cache.get(k); if (hit) return hit
  const v = await derive(await unwrapSecret(r.wrapped, aad(r.version)), r.version); cache.set(k, v); return v
}
export async function getActiveKeys(): Promise<NetworkKeys | null> {
  const r = (await listKeyRecords()).filter((x) => x.status === 'ACTIVE').sort((a, b) => b.version - a.version)[0]; return r ? keysOf(r) : null
}
/** Keys usable to VERIFY a message of `version`: ACTIVE, or PREVIOUS still inside its grace window. Never RETIRED/REVOKED. */
export async function getKeysForVersion(version: number, now = Date.now()): Promise<NetworkKeys | null> {
  const r = (await listKeyRecords()).find((x) => x.version === version); if (!r) return null
  if (r.status === 'ACTIVE' || (r.status === 'PREVIOUS' && (r.retireAt === undefined || r.retireAt > now))) return keysOf(r)
  return null
}
/** Raw bytes (for wrapping to another device or encrypted export). Only the command center ever needs this. */
export async function exportRaw(version: number): Promise<Uint8Array> {
  const r = (await listKeyRecords()).find((x) => x.version === version); if (!r) throw new Error('Unknown key version'); return unwrapSecret(r.wrapped, aad(version))
}
export async function acceptableVersions(now = Date.now()): Promise<number[]> {
  return (await listKeyRecords()).filter((r) => r.status === 'ACTIVE' || (r.status === 'PREVIOUS' && (r.retireAt === undefined || r.retireAt > now))).map((r) => r.version)
}
export async function clearKeyring() { await ksDelete(KR); cache.clear(); await audit('key.clear') }
export function generateRaw(): Uint8Array { return crypto.getRandomValues(new Uint8Array(32)) }

/** One-time migration of the pre-phase-2 plaintext key (settings.security.networkKey) into the vault. The plaintext is deleted. */
export async function migrateLegacyKey(): Promise<boolean> {
  const row = await getDb().applicationSettings.get('security.networkKey')
  if (!row || typeof row.value !== 'string') return false
  const raw = Uint8Array.from(atob(row.value), (c) => c.charCodeAt(0))
  if ((await listKeyRecords()).length === 0 && raw.length === 32) await installKey(raw, 1)
  await getDb().applicationSettings.delete('security.networkKey'); await audit('key.migrated', { detail: 'plaintext key moved into vault and deleted' })
  return true
}
void b64
