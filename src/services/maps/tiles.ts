/** Offline tile storage. Tiles live in IndexedDB; nothing here ever touches the network. */
import L from 'leaflet'
import { getDb, type MapTile } from '@/database/db'
import { uid, nowIso } from '@/utils/id'
import type { MapPackage } from '@/types'
import { assertCan } from '@/security/authz'
import { removePackData } from './pmtilesPacks'

export const tileKey = (pkg: string, z: number, x: number, y: number) => `${pkg}/${z}/${x}/${y}`
export const parseTilePath = (path: string) => {
  const m = /(?:^|\/)(\d{1,2})\/(\d+)\/(\d+)\.(png|jpe?g|webp)$/i.exec(path.replace(/\\/g, '/'))
  return m ? { z: +m[1], x: +m[2], y: +m[3], ext: m[4].toLowerCase().replace('jpeg', 'jpg') as 'png' | 'jpg' | 'webp' } : null
}
const tile2lng = (x: number, z: number) => (x / 2 ** z) * 360 - 180
const tile2lat = (y: number, z: number) => { const n = Math.PI - (2 * Math.PI * y) / 2 ** z; return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))) }

/** Import a directory/zip-extracted tile pyramid ({z}/{x}/{y}.png). Returns the created package. */
export async function importTiles(name: string, files: { path: string; blob: Blob }[], onProgress?: (n: number, total: number) => void): Promise<MapPackage> {
  await assertCan('maps.import')
  const db = getDb(); const id = uid('map')
  const rows: MapTile[] = []
  let minZ = 99, maxZ = 0, s = 90, w = 180, n = -90, e = -180, fmt: 'png' | 'jpg' | 'webp' = 'png'
  for (const f of files) {
    const t = parseTilePath(f.path); if (!t) continue
    fmt = t.ext
    minZ = Math.min(minZ, t.z); maxZ = Math.max(maxZ, t.z)
    if (t.z === minZ || true) { s = Math.min(s, tile2lat(t.y + 1, t.z)); n = Math.max(n, tile2lat(t.y, t.z)); w = Math.min(w, tile2lng(t.x, t.z)); e = Math.max(e, tile2lng(t.x + 1, t.z)) }
    rows.push({ key: tileKey(id, t.z, t.x, t.y), packageId: id, z: t.z, x: t.x, y: t.y, blob: f.blob })
  }
  if (!rows.length) throw new Error('No tiles found. Expected files named {z}/{x}/{y}.png (XYZ/slippy scheme).')
  for (let i = 0; i < rows.length; i += 500) { await db.mapTiles.bulkPut(rows.slice(i, i + 500)); onProgress?.(Math.min(rows.length, i + 500), rows.length) }
  const pkg: MapPackage = { id, name, kind: 'TILES', bounds: [s, w, n, e], minZoom: minZ, maxZoom: maxZ, tileCount: rows.length, tileFormat: fmt, importedAt: nowIso() }
  await db.mapPackages.add(pkg)
  return pkg
}
export async function deletePackage(id: string) {
  const db = getDb()
  if ((await db.mapPackages.get(id))?.kind === 'PMTILES') await removePackData(id)
  await db.transaction('rw', [db.mapPackages, db.mapTiles, db.shelters, db.hospitals, db.disasterZones], async () => {
    await db.mapTiles.where('packageId').equals(id).delete(); await db.shelters.where('packageId').equals(id).delete()
    await db.hospitals.where('packageId').equals(id).delete(); await db.disasterZones.where('packageId').equals(id).delete(); await db.mapPackages.delete(id)
  })
}
export async function getTileBlob(z: number, x: number, y: number): Promise<Blob | null> {
  const db = getDb()
  const pk = await db.mapPackages.where('kind').equals('TILES').toArray().catch(() => [] as MapPackage[])
  const pkgs = pk.length ? pk : (await db.mapPackages.toArray()).filter((p) => p.kind === 'TILES')
  // Highest zoom range wins when packages overlap
  for (const p of pkgs.sort((a, b) => (b.maxZoom ?? 0) - (a.maxZoom ?? 0))) {
    const t = await db.mapTiles.get(tileKey(p.id, z, x, y)); if (t) return t.blob
  }
  return null
}

/** Leaflet layer that serves tiles exclusively from IndexedDB. Missing tiles render as a blank grid cell – never a network request. */
export const LocalTileLayer = L.GridLayer.extend({
  createTile(this: L.GridLayer, coords: L.Coords, done: L.DoneCallback) {
    const tile = document.createElement('canvas'); const size = this.getTileSize()
    tile.width = size.x; tile.height = size.y
    const ctx = tile.getContext('2d')
    const blank = () => { if (ctx) ctx.clearRect(0, 0, size.x, size.y) } // missing tile = transparent, so the bundled basemap shows through
    getTileBlob(coords.z, coords.x, coords.y).then(async (b) => {
      if (!b || !ctx) { blank(); done(undefined, tile); return }
      try {
        const bmp = await createImageBitmap(b); ctx.drawImage(bmp, 0, 0, size.x, size.y); bmp.close?.(); done(undefined, tile)
      } catch { blank(); done(undefined, tile) }
    }).catch(() => { blank(); done(undefined, tile) })
    return tile
  },
}) as unknown as new (opts?: L.GridLayerOptions) => L.GridLayer
