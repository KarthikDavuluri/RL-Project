/**
 * Authenticated encryption for mesh messages.
 *  - Keys: versioned network keyring (security/keyring.ts). Keys are vault-wrapped at rest; HMAC/AES keys are derived with HKDF-SHA256
 *    (distinct `info` labels) and are non-extractable CryptoKeys.
 *  - Payload: AES-256-GCM, with the immutable header (incl. key version) bound as additional authenticated data.
 *  - Integrity: HMAC-SHA256 over the immutable fields incl. key version. ttl, hopCount, route, nh and acknowledged are mutable in
 *    transit and deliberately excluded. `kv` is covered, so a version cannot be stripped or downgraded undetected.
 *  - Messages without `kv` (pre-phase-2 peers) are verified with the legacy canonical form against key version 1.
 * LIMITATIONS (docs/SECURITY.md): the network key proves *membership*. Per-node authentication is provided by certificates/signatures
 * (security/identity.ts) once an authority is pinned. No forward secrecy for message payloads. This is NOT end-to-end encryption.
 */
import type { WireMessage } from './schema'
import { installKey, clearKeyring, getActiveKeys, derive, generateRaw, type NetworkKeys } from '@/security/keyring'
import { b64, unb64, b64url, unb64url, te, td, bs } from '@/utils/b64'

export { b64, unb64 }
export type { NetworkKeys }
const subtle = () => globalThis.crypto.subtle
export const generateNetworkKeyBytes = generateRaw
export const deriveKeysForTest = (raw: Uint8Array, version = 1) => derive(raw, version)

/** Legacy plaintext provisioning code (RLK1). Import-only compatibility; new exports are encrypted (RLK2, see provisioning.ts). */
export async function toProvisioningCode(raw: Uint8Array): Promise<string> {
  const h = new Uint8Array(await subtle().digest('SHA-256', bs(raw))).slice(0, 2)
  return `RLK1-${b64url(raw)}-${Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('')}`
}
export async function parseProvisioningCode(code: string): Promise<Uint8Array> {
  const m = /^RLK1-([A-Za-z0-9_-]{43})-([0-9a-f]{4})$/.exec(code.trim())
  if (!m) throw new Error('Invalid provisioning code format')
  const raw = unb64url(m[1])
  if (raw.length !== 32) throw new Error('Invalid key length')
  if ((await toProvisioningCode(raw)) !== code.trim()) throw new Error('Provisioning code checksum mismatch — re-check the code')
  return raw
}
/** Install a key as version 1, replacing any existing keyring (legacy single-key model: no node authentication). */
export async function provisionKey(raw: Uint8Array) { await clearKeyring(); await installKey(raw, 1) }
export const clearKey = clearKeyring
export const getNetworkKeys = getActiveKeys

type Immutable = Pick<WireMessage, 'v' | 'messageId' | 'emergencyId' | 'sourceNodeId' | 'destinationNodeId' | 'messageType' | 'timestamp' | 'latitude' | 'longitude' | 'severity' | 'payload' | 'enc' | 'kv'>
export function canonicalBytes(m: Immutable): Uint8Array {
  const base = [m.v, m.messageId, m.emergencyId, m.sourceNodeId, m.destinationNodeId, m.messageType, m.timestamp, m.latitude, m.longitude, m.severity, m.payload, m.enc ?? null]
  return te.encode(JSON.stringify(m.kv === undefined ? base : [...base, m.kv]))
}
function aad(m: Immutable): Uint8Array {
  const base = [m.v, m.messageId, m.emergencyId, m.sourceNodeId, m.destinationNodeId, m.messageType, m.timestamp, m.latitude, m.longitude, m.severity]
  return te.encode(JSON.stringify(m.kv === undefined ? base : [...base, m.kv]))
}
export const UNSIGNED = 'UNSIGNED'
export type Verification = 'VERIFIED' | 'UNSIGNED' | 'INVALID'

/** Seal: stamp key version, encrypt payload (except HELLO beacons) and attach MAC. With no key, returns UNSIGNED plaintext. */
export async function seal(m: WireMessage, keys: NetworkKeys | null): Promise<WireMessage> {
  if (!keys) return { ...m, mac: UNSIGNED }
  const out: WireMessage = { ...m, kv: keys.version }
  if (m.messageType !== 'HELLO') {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
    const ct = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: bs(iv), additionalData: bs(aad(out)) }, keys.encKey, bs(te.encode(JSON.stringify(m.payload)))))
    out.payload = {}; out.enc = { iv: b64(iv), ct: b64(ct) }
  }
  out.mac = b64(new Uint8Array(await subtle().sign('HMAC', keys.macKey, bs(canonicalBytes(out)))))
  return out
}
export async function verify(m: WireMessage, keys: NetworkKeys | null): Promise<Verification> {
  if (m.mac === UNSIGNED) return 'UNSIGNED'
  if (!keys) return 'INVALID' // cannot authenticate a signed packet without the matching key version
  try { return (await subtle().verify('HMAC', keys.macKey, bs(unb64(m.mac)), bs(canonicalBytes(m)))) ? 'VERIFIED' : 'INVALID' } catch { return 'INVALID' }
}
/** Decrypt payload of a verified message (no-op for plaintext). Throws if GCM authentication fails. */
export async function open(m: WireMessage, keys: NetworkKeys | null): Promise<WireMessage> {
  if (!m.enc) return m
  if (!keys) throw new Error('Encrypted message but no matching network key')
  const pt = await subtle().decrypt({ name: 'AES-GCM', iv: bs(unb64(m.enc.iv)), additionalData: bs(aad(m)) }, keys.encKey, bs(unb64(m.enc.ct)))
  return { ...m, payload: JSON.parse(td.decode(pt)), enc: undefined }
}
