/** Shelter headcount and supplies, kept in the database and shared over the mesh. The newest report wins. */
import { getDb } from '@/database/db'
import { nowIso } from '@/utils/id'
import { assertCan } from '@/security/authz'
import { BROADCAST_ID, shelterStatusPayload } from '@/communication/schema'
import type { CommunicationManager } from '@/communication/CommunicationManager'
import type { Shelter, SupplyLevel } from '@/types'
import type { z } from 'zod'

export type ShelterReport = z.infer<typeof shelterStatusPayload>
export const bedsFree = (s: Pick<Shelter, 'capacity' | 'status'>) => (s.capacity !== undefined && s.status ? Math.max(0, s.capacity - s.status.occupancy) : null)

const samePlace = (a: { name: string; lat: number; lng: number }, b: { name: string; lat: number; lng: number }) => a.name === b.name && Math.abs(a.lat - b.lat) < 1e-4 && Math.abs(a.lng - b.lng) < 1e-4

export async function applyShelterStatus(r: ShelterReport): Promise<boolean> {
  const db = getDb()
  return db.transaction('rw', db.shelters, async () => {
    // imported data gets different ids on each device, so fall back to matching the place itself
    const old = (await db.shelters.get(r.shelterId)) ?? (await db.shelters.filter((s) => samePlace(s, r)).first())
    if (old?.status && Date.parse(old.status.updatedAt) >= Date.parse(r.updatedAt)) return false
    const status = { occupancy: r.occupancy, water: r.water, medical: r.medical, note: r.note, updatedAt: r.updatedAt }
    await db.shelters.put({ ...(old ?? { id: r.shelterId, name: r.name, lat: r.lat, lng: r.lng, packageId: 'mesh' }), capacity: r.capacity, status })
    return true
  })
}

const reportOf = (s: Shelter): ShelterReport => ({ shelterId: s.id, name: s.name, lat: s.lat, lng: s.lng, capacity: s.capacity ?? 0, ...s.status! })
async function broadcast(comm: CommunicationManager, r: ShelterReport) {
  await comm.send(comm.create({ messageType: 'SHELTER_STATUS', emergencyId: `shelter-${r.shelterId}`.slice(0, 80), destinationNodeId: BROADCAST_ID, severity: 'LOW', latitude: r.lat, longitude: r.lng, payload: r }))
}

export async function reportShelterStatus(id: string, input: { capacity: number; occupancy: number; water: SupplyLevel; medical: SupplyLevel; note?: string }, comm: CommunicationManager) {
  await assertCan('shelter.update')
  const s = await getDb().shelters.get(id); if (!s) throw new Error('Unknown shelter')
  const r = shelterStatusPayload.parse({ shelterId: s.id, name: s.name.slice(0, 120), lat: s.lat, lng: s.lng, ...input, note: input.note?.trim() || undefined, updatedAt: nowIso() })
  await applyShelterStatus(r)
  await broadcast(comm, r)
  return r
}
export async function rebroadcastShelters(comm: CommunicationManager): Promise<number> {
  const list = (await getDb().shelters.toArray()).filter((s) => s.status)
  for (const s of list) await broadcast(comm, reportOf(s))
  return list.length
}
