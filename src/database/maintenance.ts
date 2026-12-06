/** Storage-pressure relief and database recovery helpers. Nothing here ever deletes emergencies, assignments, users or keys. */
import Dexie from 'dexie'
import { getDb, TABLE_NAMES, currentProfile, setDb, RescueLinkDB } from './db'
import { audit } from './audit'
import { MAX_MESSAGE_AGE_MS } from '@/communication/MessageDeduplication'

export interface ReclaimResult { seen: number; queue: number; messages: number; audit: number }
/** Frees space from regenerable/expired data only. Safe to call at any time (e.g. after a QuotaExceededError). */
export async function reclaimSpace(now = Date.now()): Promise<ReclaimResult> {
  const db = getDb(); const r: ReclaimResult = { seen: 0, queue: 0, messages: 0, audit: 0 }
  r.seen = await db.seenMessages.where('seenAt').below(now - MAX_MESSAGE_AGE_MS).delete() // outside the replay window anyway
  const dayAgo = now - 24 * 3600_000
  const q = await db.messageQueue.filter((x) => (x.state === 'ACKED' || x.state === 'RELAYED_OUT' || x.state === 'EXPIRED') && x.createdAt < dayAgo).primaryKeys()
  await db.messageQueue.bulkDelete(q); r.queue = q.length
  const m = await db.messages.filter((x) => (x.messageType === 'RELAY_NOTICE' || x.direction === 'RELAY') && Date.parse(x.receivedAt) < dayAgo).primaryKeys()
  await db.messages.bulkDelete(m); r.messages = m.length
  const total = await db.auditLogs.count()
  if (total > 5000) { const old = await db.auditLogs.orderBy('at').limit(total - 5000).primaryKeys(); await db.auditLogs.bulkDelete(old); r.audit = old.length }
  await audit('storage.reclaim', { detail: JSON.stringify(r) })
  return r
}
export async function storageEstimate(): Promise<{ usage: number; quota: number; persisted: boolean } | null> {
  try { const e = await navigator.storage.estimate(); return { usage: e.usage ?? 0, quota: e.quota ?? 0, persisted: (await navigator.storage.persisted?.()) ?? false } } catch { return null }
}
/** Ask the browser not to evict this origin's data under storage pressure. */
export async function requestPersistence(): Promise<boolean> { try { return (await navigator.storage?.persist?.()) ?? false } catch { return false } }

export type OpenResult = { ok: true } | { ok: false; error: string; kind: 'VERSION' | 'BLOCKED' | 'CORRUPT' | 'UNKNOWN' }
export async function tryOpen(): Promise<OpenResult> {
  try { await getDb().open(); return { ok: true } } catch (e) {
    const n = (e as Error)?.name ?? ''
    return { ok: false, error: (e as Error)?.message ?? String(e), kind: n === 'VersionError' ? 'VERSION' : n === 'DatabaseClosedError' ? 'BLOCKED' : /UnknownError|InvalidState|Corrupt/i.test(n + (e as Error)?.message) ? 'CORRUPT' : 'UNKNOWN' }
  }
}
/** Best-effort read of every table that is still readable (never the keystore). Used before a destructive reset. */
export async function salvage(): Promise<{ readable: Record<string, unknown[]>; unreadable: string[] }> {
  const readable: Record<string, unknown[]> = {}, unreadable: string[] = []; const db = getDb()
  for (const t of TABLE_NAMES) { try { readable[t] = await (db as unknown as Record<string, { toArray(): Promise<unknown[]> }>)[t].toArray() } catch { unreadable.push(t) } }
  return { readable, unreadable }
}
/** Deletes THIS profile's database and creates a fresh empty one. Irreversible — callers must confirm and offer salvage() first. */
export async function resetDatabase(): Promise<void> {
  const name = getDb().name; try { getDb().close() } catch { /* already closed */ }
  await Dexie.delete(name); const fresh = new RescueLinkDB(`rescuelink-${currentProfile()}`); setDb(fresh); await fresh.open()
  await audit('db.reset', { detail: name })
}
