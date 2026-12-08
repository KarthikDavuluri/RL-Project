/** Live danger areas drawn at the command center and carried to every device over the mesh. Last update wins. */
import { getDb } from '@/database/db'
import { uid, nowIso } from '@/utils/id'
import { assertCan } from '@/security/authz'
import { audit } from '@/database/audit'
import { BROADCAST_ID, HAZARD_KINDS, MAX_HAZARD_POINTS, hazardPayload } from '@/communication/schema'
import type { CommunicationManager } from '@/communication/CommunicationManager'
import type { DisasterZone } from '@/types'
import type { z } from 'zod'

export type HazardKind = (typeof HAZARD_KINDS)[number]
export type HazardPayload = z.infer<typeof hazardPayload>
export const HAZARD_LABEL: Record<HazardKind, string> = { FLOOD: 'Flooded area', BLOCKED_ROAD: 'Blocked road', FIRE: 'Fire', COLLAPSE: 'Collapse risk', OTHER: 'Danger' }
const KEEP_REMOVED_MS = 24 * 3600_000

const toRow = (h: HazardPayload): DisasterZone => {
  const ring = h.ring.map(([lat, lng]) => [lng, lat])
  return { id: h.hazardId, name: h.name, kind: h.kind, severity: 'HIGH', geojson: { type: 'Polygon', coordinates: [[...ring, ring[0]]] }, live: true, updatedAt: h.updatedAt, removed: !!h.removed }
}
export function toPayload(z: DisasterZone): HazardPayload | null {
  if (!z.live || z.geojson.type !== 'Polygon') return null
  const ring = z.geojson.coordinates[0].slice(0, -1).map(([lng, lat]) => [lat, lng] as [number, number])
  return { hazardId: z.id, name: z.name, kind: z.kind as HazardKind, ring, updatedAt: z.updatedAt!, ...(z.removed ? { removed: true } : {}) }
}

/** Applies a received (or local) hazard. Returns true if it changed what this device shows. */
export async function applyHazard(h: HazardPayload): Promise<boolean> {
  const db = getDb()
  return db.transaction('rw', db.disasterZones, async () => {
    const old = await db.disasterZones.get(h.hazardId)
    if (old && (!old.live || Date.parse(old.updatedAt ?? '') >= Date.parse(h.updatedAt))) return false // never overwrite imported data or newer news
    await db.disasterZones.put(toRow(h))
    return !(h.removed && !old)
  })
}

async function broadcast(comm: CommunicationManager, h: HazardPayload) {
  await comm.send(comm.create({ messageType: 'HAZARD', emergencyId: h.hazardId, destinationNodeId: BROADCAST_ID, severity: 'HIGH', latitude: h.ring[0][0], longitude: h.ring[0][1], payload: h }))
}

export async function publishHazard(input: { name: string; kind: HazardKind; ring: [number, number][] }, comm: CommunicationManager): Promise<HazardPayload> {
  await assertCan('hazard.manage')
  if (input.ring.length < 3) throw new Error('Mark at least three corners on the map')
  if (input.ring.length > MAX_HAZARD_POINTS) throw new Error(`Use at most ${MAX_HAZARD_POINTS} corners`)
  const round = (n: number) => Math.round(n * 1e5) / 1e5
  const h = hazardPayload.parse({ hazardId: uid('hz'), name: input.name.trim() || HAZARD_LABEL[input.kind], kind: input.kind, ring: input.ring.map(([a, b]) => [round(a), round(((b + 540) % 360) - 180)]), updatedAt: nowIso() })
  await applyHazard(h)
  await broadcast(comm, h)
  await audit('hazard.publish', { target: h.hazardId, detail: h.name })
  return h
}

export async function clearHazard(id: string, comm: CommunicationManager) {
  await assertCan('hazard.manage')
  const z = await getDb().disasterZones.get(id); const h = z && toPayload(z)
  if (!h) throw new Error('Unknown hazard area')
  const gone = { ...h, removed: true, updatedAt: nowIso() }
  await applyHazard(gone)
  await broadcast(comm, gone)
  await audit('hazard.clear', { target: id })
}

/** Command center: repeat current hazard news so devices that join later learn it. */
export async function rebroadcastHazards(comm: CommunicationManager, now = Date.now()): Promise<number> {
  const rows = await getDb().disasterZones.toArray()
  let n = 0
  for (const z of rows) {
    const h = toPayload(z)
    if (!h || (h.removed && now - Date.parse(h.updatedAt) > KEEP_REMOVED_MS)) continue
    await broadcast(comm, h); n++
  }
  return n
}
