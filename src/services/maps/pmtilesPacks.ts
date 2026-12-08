/**
 * Street-level offline map packs: single `.pmtiles` files, imported from the device or fetched once from the local relay.
 * The file is kept in the browser's Cache Storage; only its description lives in the database.
 */
import { PMTiles, TileType, type Source } from 'pmtiles'
import { getDb } from '@/database/db'
import { uid, nowIso } from '@/utils/id'
import { assertCan } from '@/security/authz'
import type { MapPackage } from '@/types'

const CACHE = 'rescuelink-map-packs'
const keyFor = (id: string) => `/offline-packs/${id}.pmtiles`

export function blobSource(blob: Blob, key: string): Source {
  return { getKey: () => key, getBytes: async (offset: number, length: number) => ({ data: await blob.slice(offset, offset + length).arrayBuffer() }) }
}
function storage(): CacheStorage {
  if (typeof caches === 'undefined') throw new Error('This browser cannot store map packs (Cache Storage needs HTTPS or localhost).')
  return caches
}

export async function importPmtiles(name: string, file: Blob): Promise<MapPackage> {
  await assertCan('maps.import')
  const id = uid('pm')
  let header
  try { header = await new PMTiles(blobSource(file, id)).getHeader() } catch { throw new Error('That file is not a readable .pmtiles map pack') }
  const format = header.tileType === TileType.Mvt ? 'mvt' : header.tileType === TileType.Png ? 'png' : header.tileType === TileType.Jpeg ? 'jpg' : header.tileType === TileType.Webp ? 'webp' : null
  if (!format) throw new Error('This map pack uses a tile type that is not supported (vector MVT, PNG, JPEG or WebP only)')
  try { await (await storage().open(CACHE)).put(keyFor(id), new Response(file, { headers: { 'content-type': 'application/octet-stream' } })) }
  catch (e) { throw new Error(`Could not store the map pack: ${(e as Error).message}. The device may be out of storage space.`) }
  const pkg: MapPackage = {
    id, name: name.replace(/\.pmtiles$/i, '').slice(0, 120) || 'Map pack', kind: 'PMTILES', tileCount: 0, tileFormat: format,
    minZoom: header.minZoom, maxZoom: header.maxZoom, bounds: [header.minLat, header.minLon, header.maxLat, header.maxLon], importedAt: nowIso(),
    description: `${format === 'mvt' ? 'Vector' : 'Raster'} pack, z${header.minZoom}–${header.maxZoom}, ${(file.size / 1048576).toFixed(1)} MB`,
  }
  await getDb().mapPackages.add(pkg)
  return pkg
}

export async function packBlob(id: string): Promise<Blob | null> {
  const hit = await (await storage().open(CACHE)).match(keyFor(id))
  return hit ? hit.blob() : null
}
export async function removePackData(id: string) {
  if (typeof caches === 'undefined') return
  await (await caches.open(CACHE)).delete(keyFor(id))
}

export interface RelayPack { name: string; size: number }
/** Packs offered by the relay that served this page. Empty when not served by a relay. */
export async function listRelayPacks(): Promise<RelayPack[]> {
  try {
    const r = await fetch('/maps/index.json', { cache: 'no-store' })
    const j = await r.json() as { packs?: RelayPack[] }
    return Array.isArray(j.packs) ? j.packs.filter((p) => typeof p.name === 'string' && p.name.endsWith('.pmtiles')) : []
  } catch { return [] }
}
export async function downloadRelayPack(name: string): Promise<MapPackage> {
  const r = await fetch(`/maps/${encodeURIComponent(name)}`)
  if (!r.ok) throw new Error(`The relay could not send ${name}`)
  return importPmtiles(name, await r.blob())
}
