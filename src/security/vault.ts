/**
 * Key vault. Secrets at rest are protected two ways:
 *  1. Private keys (node identity, authority) are generated NON-EXTRACTABLE: their bytes never exist in JS or in storage; the browser
 *     keeps an opaque handle in IndexedDB.
 *  2. Symmetric network keys are stored only as AES-256-GCM ciphertext under a NON-EXTRACTABLE per-device vault key. A database dump,
 *     a copied profile file or a backup therefore contains no usable key material.
 * Threat model limit (documented in SECURITY.md): code running inside this origin on an unlocked profile can still ask the browser to use
 * the keys; the vault defeats offline extraction, not a compromised page. OS disk encryption/profile lock remain necessary.
 */
import { getDb } from '@/database/db'
import { b64, unb64, te, td, bs } from '@/utils/b64'

export async function ksGet<T>(key: string): Promise<T | undefined> { return (await getDb().keystore.get(key))?.value as T | undefined }
export async function ksPut(key: string, value: unknown) { await getDb().keystore.put({ key, value }) }
export async function ksDelete(key: string) { await getDb().keystore.delete(key) }

const pending = new Map<string, Promise<CryptoKey>>()
export function vaultKey(): Promise<CryptoKey> {
  const name = getDb().name
  let p = pending.get(name)
  if (!p) {
    p = (async () => {
      const existing = await ksGet<CryptoKey>('vault.key'); if (existing) return existing
      const k = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
      await ksPut('vault.key', k); return k
    })()
    pending.set(name, p); p.catch(() => pending.delete(name))
  }
  return p
}
export interface Wrapped { iv: string; ct: string }
export async function wrapSecret(raw: Uint8Array, aad: string): Promise<Wrapped> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: bs(iv), additionalData: bs(te.encode(aad)) }, await vaultKey(), bs(raw)))
  return { iv: b64(iv), ct: b64(ct) }
}
export async function unwrapSecret(w: Wrapped, aad: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bs(unb64(w.iv)), additionalData: bs(te.encode(aad)) }, await vaultKey(), bs(unb64(w.ct))))
}
/** Test/maintenance: forget the cached vault promise (e.g. after the database object was replaced). */
export const _resetVaultCache = () => pending.clear()
void td
