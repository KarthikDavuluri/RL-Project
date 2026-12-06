/** Offline map coverage: tells operators which regions/zoom levels actually exist on THIS device. */
import { getDb } from '@/database/db'
import { tileXY } from '@/utils/geo'
import { tileKey } from './tiles'
import type { MapPackage } from '@/types'

export interface ViewBounds { south: number; west: number; north: number; east: number }
export const packageCovers = (p: MapPackage, lat: number, lng: number, zoom?: number): boolean => {
  if (p.kind !== 'TILES' || !p.bounds) return false
  const [s, w, n, e] = p.bounds
  const inBox = lat >= s && lat <= n && lng >= w && lng <= e
  return inBox && (zoom === undefined || (zoom >= (p.minZoom ?? 0) && zoom <= (p.maxZoom ?? 99)))
}
export function coverageAt(pkgs: MapPackage[], lat: number, lng: number) {
  const hit = pkgs.filter((p) => packageCovers(p, lat, lng))
  return { covered: hit.length > 0, packages: hit.map((p) => p.name), minZoom: hit.length ? Math.min(...hit.map((p) => p.minZoom ?? 0)) : null, maxZoom: hit.length ? Math.max(...hit.map((p) => p.maxZoom ?? 0)) : null }
}
/** Fraction of the tiles in the current viewport (at `zoom`) that are really stored. Samples at most `cap` tiles. */
export async function viewCoverage(b: ViewBounds, zoom: number, cap = 256): Promise<{ total: number; present: number; ratio: number; zoom: number }> {
  const z = Math.round(zoom)
  const a = tileXY(b.north, b.west, z), c = tileXY(b.south, b.east, z)
  const x0 = Math.min(a.x, c.x), x1 = Math.max(a.x, c.x), y0 = Math.min(a.y, c.y), y1 = Math.max(a.y, c.y)
  const all: [number, number][] = []
  for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) all.push([x, y])
  const step = Math.max(1, Math.ceil(all.length / cap)); const sample = all.filter((_, i) => i % step === 0)
  const pkgs = (await getDb().mapPackages.toArray()).filter((p) => p.kind === 'TILES')
  if (!pkgs.length) return { total: sample.length, present: 0, ratio: 0, zoom: z }
  const keys = sample.flatMap(([x, y]) => pkgs.map((p) => tileKey(p.id, z, x, y)))
  const found = await getDb().mapTiles.bulkGet(keys)
  let present = 0
  for (let i = 0; i < sample.length; i++) if (found.slice(i * pkgs.length, (i + 1) * pkgs.length).some(Boolean)) present++
  return { total: sample.length, present, ratio: sample.length ? present / sample.length : 0, zoom: z }
}
export async function renamePackage(id: string, name: string) {
  const n = name.trim().slice(0, 80); if (!n) throw new Error('Name required')
  await getDb().mapPackages.update(id, { name: n })
}
