import { getDb } from './db'
import { uid, nowIso } from '@/utils/id'
import type { Role } from '@/types'
export async function audit(action: string, opts: { actorId?: string; actorRole?: Role; target?: string; detail?: string } = {}) {
  try { await getDb().auditLogs.add({ id: uid('aud'), at: nowIso(), action, ...opts }) } catch { /* audit must never break the flow */ }
}
