import { getDb, TABLE_NAMES } from './db'
import { audit } from './audit'
import { assertCan } from '@/security/authz'
import { getTrust } from '@/security/identity'

export interface BackupFile { app: 'rescuelink'; version: 2 | 3; exportedAt: string; profile: string; tables: Record<string, unknown[]> }

/** Export every table (except bulky map tiles) to a JSON-serialisable object. */
export async function exportAll(): Promise<BackupFile> {
  const db = getDb()
  const tables: Record<string, unknown[]> = {}
  for (const t of TABLE_NAMES) tables[t] = await db.table(t).toArray()
  await audit('backup.export')
  return { app: 'rescuelink', version: 3, exportedAt: new Date().toISOString(), profile: db.name, tables }
}

export function validateBackup(x: unknown): x is BackupFile {
  const b = x as BackupFile
  return !!b && b.app === 'rescuelink' && typeof b.tables === 'object' && b.tables !== null &&
    Object.keys(b.tables).every((k) => (TABLE_NAMES as readonly string[]).includes(k) && Array.isArray(b.tables[k]))
}

/** Restore replaces all listed tables atomically. */
export async function restoreAll(file: unknown): Promise<number> {
  await assertCan('data.restore')
  if (!validateBackup(file)) throw new Error('Not a valid RescueLink backup file')
  const db = getDb()
  let n = 0
  await db.transaction('rw', TABLE_NAMES.map((t) => db.table(t)), async () => {
    for (const t of Object.keys(file.tables)) {
      // The audit trail is append-only evidence and revocation records are security state: a restore may ADD to them, never erase or un-revoke.
      if (t === 'auditLogs') { await db.table(t).bulkPut(file.tables[t]); n += file.tables[t].length; continue }
      if (t === 'devices') {
        const current = await db.devices.toArray(); const revoked = new Set(current.filter((d) => d.revoked).map((d) => d.nodeId))
        const restored = (file.tables[t] as { nodeId: string; revoked?: boolean }[]).map((d) => (revoked.has(d.nodeId) ? { ...d, revoked: true } : d))
        await db.devices.bulkPut(restored as never); n += restored.length; continue // keeps devices that are not in the backup too
      }
      await db.table(t).clear()
      await db.table(t).bulkPut(file.tables[t])
      n += file.tables[t].length
    }
  })
  await syncRevocationsFromCrl()
  await audit('backup.restore', { detail: `${n} records` })
  return n
}

/* ---- Encrypted backups: a backup holds password hashes and the network key, so exports are passphrase-protected. ---- */
import { b64, unb64 } from '@/communication/MessageEncryption'
export interface EncryptedBackup { app: 'rescuelink'; enc: true; v: 1; iterations: number; salt: string; iv: string; ct: string }
const BK_ITER = 310_000
async function bkKey(pass: string, salt: Uint8Array, iterations: number) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass) as BufferSource, 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt as BufferSource, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
}
export async function exportEncrypted(passphrase: string, iterations = BK_ITER): Promise<EncryptedBackup> {
  if (passphrase.length < 8) throw new Error('Backup passphrase must be at least 8 characters')
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, await bkKey(passphrase, salt, iterations), new TextEncoder().encode(JSON.stringify(await exportAll())) as BufferSource))
  return { app: 'rescuelink', enc: true, v: 1, iterations, salt: b64(salt), iv: b64(iv), ct: b64(ct) }
}
export const isEncryptedBackup = (x: unknown): x is EncryptedBackup => !!x && (x as EncryptedBackup).enc === true && (x as EncryptedBackup).app === 'rescuelink'
export async function decryptBackup(file: EncryptedBackup, passphrase: string): Promise<BackupFile> {
  try {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(file.iv) as BufferSource }, await bkKey(passphrase, unb64(file.salt), file.iterations), unb64(file.ct) as BufferSource)
    return JSON.parse(new TextDecoder().decode(pt))
  } catch { throw new Error('Wrong passphrase or corrupted backup') }
}

/** After any restore, the signed CRL (keystore) is the source of truth: every id on it is marked revoked in the devices table. */
async function syncRevocationsFromCrl() {
  const t = await getTrust(); if (!t) return
  for (const id of t.crl.revoked) await getDb().devices.update(id, { revoked: true })
}
