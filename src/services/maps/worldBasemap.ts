/**
 * Whole-world offline overview (Natural Earth countries via world-atlas, public/map-data/world-countries.json).
 * Precached by the service worker, so the entire planet renders with no network and no city pack.
 */
import L from 'leaflet'
import { WORLD_CITIES } from '@/data/worldCities'
import { pickCityLabels } from './cities'

type Ring = number[][]
/** Label anchor and size of a country's largest part. */
export function labelSpot(g: GeoJSON.Geometry): { lat: number; lng: number; width: number } | null {
  const polys: Ring[][] = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []
  let best: { lat: number; lng: number; width: number; area: number } | null = null
  for (const [outer] of polys) {
    let w = 180, e = -180, s = 90, n = -90
    for (const [x, y] of outer) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y) }
    const area = (e - w) * (n - s)
    if (e - w < 300 && (!best || area > best.area)) best = { lat: (s + n) / 2, lng: (w + e) / 2, width: e - w, area }
  }
  return best
}

/**
 * Russia and Fiji cross the date line; drawn as stored, their outlines streak across the whole map.
 * Keeps each ring continuous by letting longitude pass 180. Antarctica (around the pole) is left alone.
 */
export function unwrapRing(ring: Ring): Ring {
  if (ring.some(([, y]) => y < -80)) return ring
  let shift = 0, last = ring[0]?.[0] ?? 0
  return ring.map(([x, y]) => {
    if (x - last > 180) shift -= 360; else if (last - x > 180) shift += 360
    last = x
    return [x + shift, y]
  })
}

export async function loadWorld(): Promise<GeoJSON.FeatureCollection> {
  const [{ feature }, res] = await Promise.all([import('topojson-client'), fetch('/map-data/world-countries.json')])
  const topo = await res.json() as Parameters<typeof feature>[0]
  const fc = feature(topo, (topo as unknown as { objects: { countries: never } }).objects.countries) as unknown as GeoJSON.FeatureCollection
  for (const { geometry: g } of fc.features) {
    if (g.type === 'Polygon') g.coordinates = g.coordinates.map(unwrapRing)
    else if (g.type === 'MultiPolygon') g.coordinates = g.coordinates.map((p) => p.map(unwrapRing))
  }
  return fc
}

export async function addWorldBasemap(map: L.Map, pane: string, alive: () => boolean): Promise<void> {
  const fc = await loadWorld()
  if (!alive()) return
  L.geoJSON(fc, { pane, interactive: false, style: { color: '#b6bcc4', weight: 1, fillColor: '#f2f0eb', fillOpacity: 1 } }).addTo(map)
  const names = L.layerGroup().addTo(map)
  const spots = fc.features.map((f) => ({ name: String(f.properties?.name ?? ''), spot: labelSpot(f.geometry) })).filter((x) => x.name && x.spot)
  const draw = () => {
    names.clearLayers()
    const z = map.getZoom(); if (z < 2 || z > 6) return
    const view = map.getBounds(), pxPerDegree = (256 * 2 ** z) / 360
    for (const { name, spot } of spots) {
      if (!view.contains([spot!.lat, spot!.lng]) || spot!.width * pxPerDegree < name.length * 6 + 8) continue
      const el = document.createElement('div'); el.textContent = name
      L.marker([spot!.lat, spot!.lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'rl-country', html: el, iconSize: [0, 0] }) }).addTo(names)
    }
  }
  draw(); map.on('moveend', draw)
  addCityNames(map, alive)
}

function addCityNames(map: L.Map, alive: () => boolean) {
  const layer = L.layerGroup().addTo(map)
  const draw = () => {
    if (!alive()) return
    layer.clearLayers()
    const view = map.getBounds().pad(0.05)
    const inView = WORLD_CITIES.filter((c) => view.contains([c.lat, c.lng]))
    for (const c of pickCityLabels(inView, map.getZoom(), (x) => map.latLngToContainerPoint([x.lat, x.lng]))) {
      const el = document.createElement('div'); el.className = 'rl-city-name'; el.textContent = c.name
      L.marker([c.lat, c.lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: 'rl-city', html: el, iconSize: [0, 0] }) }).addTo(layer)
    }
  }
  draw(); map.on('moveend', draw)
}
