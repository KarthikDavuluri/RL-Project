/** Persistent store-and-forward queue (IndexedDB). Failed transmissions are never discarded silently. */
import { getDb, type QueueItem, type QueueState } from '@/database/db'
import { messagePriority, type WireMessage } from './schema'
import { ACK_REQUIRED } from './MeshRouter'

export const RETRY = {
  /** Retry limits. SOS uses a much higher limit because losing it is the worst outcome. */
  maxAttempts: { SOS: 60, default: 8, relay: 6 },
  baseDelayMs: 2000, maxDelayMs: 5 * 60_000,
  ttlMs: { SOS: 72 * 3600_000, default: 24 * 3600_000 },
}
export const backoff = (attempts: number, max = RETRY.maxDelayMs) => Math.min(max, RETRY.baseDelayMs * 2 ** Math.min(attempts, 10))

export async function enqueue(envelope: WireMessage, kind: 'ORIGIN' | 'RELAY', now = Date.now()): Promise<QueueItem> {
  const sos = envelope.messageType === 'SOS'
  const item: QueueItem = {
    messageId: envelope.messageId, envelope, kind, priority: messagePriority(envelope) + (envelope.severity === 'CRITICAL' && sos ? 50 : 0),
    state: 'PENDING', attempts: 0, nextAttemptAt: now, createdAt: now,
    maxAttempts: kind === 'RELAY' ? RETRY.maxAttempts.relay : sos ? RETRY.maxAttempts.SOS : RETRY.maxAttempts.default,
    expiresAt: now + (sos ? RETRY.ttlMs.SOS : RETRY.ttlMs.default),
    // Relays also keep ACK-requiring traffic until they SEE its ACK pass by (store-and-forward across partitions).
    requiresAck: ACK_REQUIRED.has(envelope.messageType),
  }
  // put() keyed by messageId => enqueueing the same message twice cannot create a duplicate record.
  const existing = await getDb().messageQueue.get(item.messageId)
  if (existing) return existing
  await getDb().messageQueue.add(item)
  return item
}
/** Items ready to send now, highest priority first (critical SOS before anything else), oldest first within a priority. */
export async function due(now = Date.now(), limit = 20): Promise<QueueItem[]> {
  const rows = await getDb().messageQueue.where('state').anyOf(['PENDING', 'AWAITING_ACK']).toArray()
  return rows.filter((r) => r.nextAttemptAt <= now).sort((a, b) => b.priority - a.priority || a.createdAt - b.createdAt).slice(0, limit)
}
export async function expireOld(now = Date.now()): Promise<QueueItem[]> {
  const rows = await getDb().messageQueue.where('state').anyOf(['PENDING', 'AWAITING_ACK']).toArray()
  const gone = rows.filter((r) => r.expiresAt <= now)
  for (const r of gone) await getDb().messageQueue.update(r.messageId, { state: 'EXPIRED' as QueueState, lastError: 'Message expired' })
  return gone
}
/** Medium accepted the frame. ACK-requiring messages keep being retried until acknowledged. */
export async function markSent(item: QueueItem, now = Date.now()) {
  const attempts = item.attempts + 1
  if (!item.requiresAck) return getDb().messageQueue.update(item.messageId, { state: 'RELAYED_OUT', attempts, lastAttemptAt: now, lastError: undefined })
  if (attempts >= item.maxAttempts) return getDb().messageQueue.update(item.messageId, { state: 'FAILED', attempts, lastAttemptAt: now, lastError: 'No acknowledgement after retry limit' })
  return getDb().messageQueue.update(item.messageId, { state: 'AWAITING_ACK', attempts, lastAttemptAt: now, nextAttemptAt: now + backoff(attempts + 3, 5 * 60_000), lastError: undefined })
}
/** Send attempt failed. `countsAgainstLimit` is false when there was simply no transport (store-and-forward waits). */
export async function markFailedAttempt(item: QueueItem, error: string, countsAgainstLimit: boolean, now = Date.now()) {
  const attempts = item.attempts + (countsAgainstLimit ? 1 : 0)
  const dead = countsAgainstLimit && attempts >= item.maxAttempts
  return getDb().messageQueue.update(item.messageId, {
    state: dead ? 'FAILED' : 'PENDING', attempts, lastError: error, lastAttemptAt: now,
    nextAttemptAt: now + backoff(attempts, countsAgainstLimit ? RETRY.maxDelayMs : 15_000),
  })
}
export async function markAcked(messageId: string) {
  return getDb().messageQueue.update(messageId, { state: 'ACKED', lastError: undefined })
}
export async function retryNow(messageId: string) {
  return getDb().messageQueue.update(messageId, { state: 'PENDING', attempts: 0, nextAttemptAt: Date.now(), lastError: undefined })
}
export async function counts() {
  const rows = await getDb().messageQueue.toArray()
  const c = { pending: 0, awaitingAck: 0, failed: 0, acked: 0, total: rows.length }
  for (const r of rows) {
    if (r.state === 'PENDING' || r.state === 'TRANSMITTING') c.pending++
    else if (r.state === 'AWAITING_ACK') c.awaitingAck++
    else if (r.state === 'FAILED') c.failed++
    else if (r.state === 'ACKED') c.acked++
  }
  return c
}

/** Run at start-up: anything that was mid-transmission when the app died goes back to PENDING; expired items are retired. */
export async function recoverQueue(now = Date.now()) {
  const db = getDb()
  const stuck = await db.messageQueue.where('state').equals('TRANSMITTING').toArray()
  for (const s of stuck) await db.messageQueue.update(s.messageId, { state: 'PENDING', nextAttemptAt: now, lastError: 'recovered after restart' })
  const gone = await expireOld(now)
  return { recovered: stuck.length, expired: gone.length }
}
