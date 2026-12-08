/**
 * Air-gapped relay: a queued, signed packet is shown as one or more QR codes and read by another device's camera.
 * The reader feeds it through the normal inbound pipeline, so signatures, revocation, replay and TTL all apply.
 */
import { getDb } from '@/database/db'
import { encodeMessage } from './MessageSerializer'
import { b64url, unb64url } from '@/utils/b64'
import type { WireMessage } from './schema'

export const QR_PREFIX = 'RLQ1'
export const QR_CHUNK = 600
export const MAX_QR_PARTS = 24

export function toQrParts(envelope: WireMessage, id = Math.random().toString(36).slice(2, 8)): string[] {
  const { nh: _hint, ...env } = envelope // a next-hop hint would make the reader ignore the packet
  const data = b64url(encodeMessage(env as WireMessage))
  const total = Math.ceil(data.length / QR_CHUNK)
  if (total > MAX_QR_PARTS) throw new Error('This packet is too large for QR transfer')
  return Array.from({ length: total }, (_, i) => `${QR_PREFIX}|${id}|${i + 1}|${total}|${data.slice(i * QR_CHUNK, (i + 1) * QR_CHUNK)}`)
}

export type Collected = { done: false; have: number; total: number } | { done: true; bytes: Uint8Array } | { error: string }
export class QrCollector {
  private id = ''
  private parts: string[] = []
  private total = 0
  add(text: string): Collected {
    const m = /^RLQ1\|([a-z0-9]{1,12})\|(\d{1,2})\|(\d{1,2})\|([A-Za-z0-9_-]+)$/.exec(text.trim())
    if (!m) return { error: 'Not a RescueLink QR code' }
    const [, id, i, n, chunk] = m; const index = Number(i), total = Number(n)
    if (!total || total > MAX_QR_PARTS || index < 1 || index > total) return { error: 'Damaged QR code' }
    if (id !== this.id || total !== this.total) { this.id = id; this.total = total; this.parts = new Array(total) }
    this.parts[index - 1] = chunk
    const have = this.parts.filter(Boolean).length
    if (have < total) return { done: false, have, total }
    const joined = this.parts.join(''); this.reset()
    try { return { done: true, bytes: unb64url(joined) } } catch { return { error: 'Damaged QR code' } }
  }
  reset() { this.id = ''; this.parts = []; this.total = 0 }
}

export interface Shareable { messageId: string; label: string; createdAt: number; envelope: WireMessage; state: string }
/** Everything this device is holding that another device might need. */
export async function shareablePackets(limit = 40): Promise<Shareable[]> {
  const rows = await getDb().messageQueue.toArray()
  return rows.filter((r) => r.state !== 'EXPIRED' && r.envelope.messageType !== 'HELLO')
    .sort((a, b) => Number(a.state === 'ACKED') - Number(b.state === 'ACKED') || b.priority - a.priority || b.createdAt - a.createdAt)
    .slice(0, limit)
    .map((r) => ({ messageId: r.messageId, createdAt: r.createdAt, envelope: r.envelope, state: r.state, label: `${r.envelope.messageType.replace(/_/g, ' ')} · ${r.envelope.emergencyId}${r.kind === 'RELAY' ? ' (relaying)' : ''}` }))
}
