import { z } from 'zod'
import { getDb } from '@/database/db'
import { uid, nowIso } from '@/utils/id'
import type { MapPackage } from '@/types'
import { assertCan } from '@/security/authz'

const featureCollection = z.object({ type: z.literal('FeatureCollection'), features: z.array(z.object({ type: z.literal('Feature'), geometry: z.any().nullable(), properties: z.record(z.string(), z.any()).nullable().optional() })) })

/**
 * Imports GeoJSON. Feature `properties.kind` selects the target: shelter | hospital | zone | road.
 * Anything else is ignored. All validation is local; the file never leaves the device.
 */
export async function importGeoJson(name: string, json: unknown, opts: { sample?: boolean } = {}): Promise<{ pkg: MapPackage; shelters: number; hospitals: number; zones: number; roads: number }> {
  await assertCan('maps.import')
  const fc = featureCollection.parse(json)
  const db = getDb(); const pkgId = uid('map'); const c = { shelters: 0, hospitals: 0, zones: 0, roads: 0 }
  const roads: GeoJSON.Feature[] = []
  await db.transaction('rw', [db.shelters, db.hospitals, db.disasterZones, db.mapPackages], async () => {
    for (const f of fc.features) {
      const kind = String(f.properties?.kind ?? '').toLowerCase(); const g = f.geometry as GeoJSON.Geometry | null
      if (!g) continue
      const nm = String(f.properties?.name ?? kind)
      if ((kind === 'shelter' || kind === 'hospital') && g.type === 'Point') {
        const [lng, lat] = g.coordinates
        if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) continue
        if (kind === 'shelter') { await db.shelters.add({ id: uid('shl'), name: nm, lat, lng, capacity: f.properties?.capacity, notes: f.properties?.notes, packageId: pkgId }); c.shelters++ }
        else { await db.hospitals.add({ id: uid('hos'), name: nm, lat, lng, beds: f.properties?.beds, notes: f.properties?.notes, packageId: pkgId }); c.hospitals++ }
      } else if (kind === 'zone' && (g.type === 'Polygon' || g.type === 'MultiPolygon')) {
        await db.disasterZones.add({ id: uid('zon'), name: nm, kind: String(f.properties?.zoneType ?? 'affected'), severity: f.properties?.severity, geojson: g, packageId: pkgId }); c.zones++
      } else if (kind === 'road' && (g.type === 'LineString' || g.type === 'MultiLineString')) { roads.push(f as GeoJSON.Feature); c.roads++ }
    }
    const pkg: MapPackage = { id: pkgId, name, kind: opts.sample ? 'SAMPLE' : 'VECTOR', tileCount: 0, importedAt: nowIso(), isSample: opts.sample, roadGeoJson: roads.length ? { type: 'FeatureCollection', features: roads } : undefined, description: `${c.shelters} shelters, ${c.hospitals} hospitals, ${c.zones} zones, ${c.roads} road segments` }
    await db.mapPackages.add(pkg)
  })
  return { pkg: (await db.mapPackages.get(pkgId))!, ...c }
}
