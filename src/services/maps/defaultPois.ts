/**
 * Shelters and hospitals that ship with the app so the map is useful before anything is imported.
 * Hospitals come from the bundled OpenStreetMap extract (unverified). The shelters are clearly marked placeholders.
 * They form an ordinary map package: delete it in Settings and it stays deleted.
 */
import { getDb } from '@/database/db'
import { getSetting, setSetting } from '@/database/settings'
import { nowIso } from '@/utils/id'
import type { Hospital, Shelter } from '@/types'

export const DEFAULT_POI_PACKAGE = 'default-pois'
interface Feature { properties: { kind: string; name: string; capacity?: number; notes?: string }; geometry: { coordinates: [number, number] } }

export async function seedDefaultPois(load: () => Promise<{ features: Feature[] }> = async () => (await fetch('/map-data/default-pois.geojson')).json()): Promise<number> {
  if (await getSetting('pois.seeded', false)) return 0
  const { features } = await load()
  const shelters: Shelter[] = [], hospitals: Hospital[] = []
  features.forEach((f, i) => {
    const [lng, lat] = f.geometry.coordinates
    const row = { id: `${DEFAULT_POI_PACKAGE}-${i}`, name: f.properties.name, lat, lng, notes: f.properties.notes, packageId: DEFAULT_POI_PACKAGE }
    if (f.properties.kind === 'shelter') shelters.push({ ...row, capacity: f.properties.capacity }); else hospitals.push(row)
  })
  const db = getDb()
  await db.transaction('rw', [db.shelters, db.hospitals, db.mapPackages], async () => {
    await db.shelters.bulkPut(shelters); await db.hospitals.bulkPut(hospitals)
    await db.mapPackages.put({ id: DEFAULT_POI_PACKAGE, name: 'Built-in places (Hyderabad)', kind: 'VECTOR', tileCount: 0, importedAt: nowIso(), description: `${hospitals.length} hospitals from OpenStreetMap (unverified), ${shelters.length} SAMPLE shelters (not real)` })
  })
  await setSetting('pois.seeded', true)
  return shelters.length + hospitals.length
}
