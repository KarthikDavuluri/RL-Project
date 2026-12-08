/** Draws a stored .pmtiles pack on a Leaflet map: vector packs with protomaps-leaflet, raster packs directly. */
import L from 'leaflet'
import { PMTiles, leafletRasterLayer } from 'pmtiles'
import { leafletLayer } from 'protomaps-leaflet'
import type { MapPackage } from '@/types'
import { blobSource, packBlob } from './pmtilesPacks'

export async function createPackLayer(pkg: MapPackage, pane: string): Promise<L.Layer | null> {
  const blob = await packBlob(pkg.id)
  if (!blob) return null
  ;(globalThis as unknown as { L: typeof L }).L = L // both libraries expect Leaflet as a global
  const archive = new PMTiles(blobSource(blob, pkg.id))
  const bounds = pkg.bounds ? L.latLngBounds([pkg.bounds[0], pkg.bounds[1]], [pkg.bounds[2], pkg.bounds[3]]) : undefined
  const common = { pane, bounds, minZoom: pkg.minZoom ?? 0, maxZoom: 19 }
  if (pkg.tileFormat === 'mvt') return leafletLayer({ ...common, url: archive as never /* protomaps-leaflet types its own older copy of pmtiles; the instance API it calls is the same */, flavor: 'light', lang: 'en', maxDataZoom: pkg.maxZoom ?? 15 }) as unknown as L.Layer
  return leafletRasterLayer(archive, { ...common, maxNativeZoom: pkg.maxZoom }) as unknown as L.Layer
}
