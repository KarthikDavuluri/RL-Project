import { getDb } from '@/database/db'

export const MAX_MESSAGE_AGE_MS = 72 * 3600_000 // replay window
export const MAX_FUTURE_SKEW_MS = 10 * 60_000

export interface DedupStore { has(id: string): Promise<boolean> | boolean; add(id: string): Promise<void> | void }

/** In-memory store (used by the simulator and tests). */
export class MemoryDedup implements DedupStore {
  private s = new Set<string>()
  has(id: string) { return this.s.has(id) }
  add(id: string) { this.s.add(id) }
}
/** Persistent store: survives restart, so replayed packets after a reboot are still rejected. */
export class DbDedup implements DedupStore {
  private mem = new Set<string>()
  async has(id: string) { return this.mem.has(id) || !!(await getDb().seenMessages.get(id)) }
  async add(id: string) { this.mem.add(id); await getDb().seenMessages.put({ messageId: id, seenAt: Date.now() }) }
  async prune(now = Date.now()) { await getDb().seenMessages.where('seenAt').below(now - MAX_MESSAGE_AGE_MS).delete() }
}

export type Freshness = 'FRESH' | 'EXPIRED' | 'FUTURE'
/** Replay / expiry check on the (MAC-protected) timestamp. */
export function checkFreshness(timestampIso: string, now = Date.now()): Freshness {
  const t = Date.parse(timestampIso)
  if (!Number.isFinite(t)) return 'EXPIRED'
  if (t > now + MAX_FUTURE_SKEW_MS) return 'FUTURE'
  if (now - t > MAX_MESSAGE_AGE_MS) return 'EXPIRED'
  return 'FRESH'
}
/** Atomically-ish test-and-set. Returns true if the id is NEW. */
export async function markIfNew(store: DedupStore, id: string): Promise<boolean> {
  if (await store.has(id)) return false
  await store.add(id)
  return true
}
