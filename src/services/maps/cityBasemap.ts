/**
 * Offline street basemap drawn from a bundled OpenStreetMap extract (see src/data/hyderabad-basemap.json, © OpenStreetMap contributors, ODbL).
 * Pure vector layers on a Leaflet canvas: no tile server, no network. Imported tile packages still draw on top for other regions.
 */
import L from 'leaflet'
import { popupElement } from '@/components/maps/MapView'

type Ring = [number, number][]
interface Data { bbox: [number, number, number, number]; roads: [string, string, Ring][]; minor: Ring[]; water: ['a' | 'l', Ring][]; green: ['a', Ring][]; places: [number, number, string, string][]; poi: [number, number, string, string][] }
/** Light, familiar street-map palette. Widths are for zoom 13 and scale with zoom; `edge` is the road outline. */
const CLASS: Record<string, { w: number; fill: string; edge: string }> = {
  ter: { w: 2.2, fill: '#ffffff', edge: '#cfd3d8' }, sec: { w: 3, fill: '#ffffff', edge: '#c4c9cf' }, pri: { w: 3.8, fill: '#fde593', edge: '#e8bd4a' },
  tru: { w: 4.4, fill: '#fbd46d', edge: '#e0a83a' }, mot: { w: 4.8, fill: '#f9c34f', edge: '#d9962b' },
}
const ORDER = ['ter', 'sec', 'pri', 'tru', 'mot']
/** Only closed rings can be filled: filling an open fragment of a lake outline paints a false triangle. */
const closed = (r: Ring) => r.length > 3 && r[0][0] === r[r.length - 1][0] && r[0][1] === r[r.length - 1][1]

/** Large lakes arrive as several outline fragments: join fragments that share an end point back into rings. */
function stitch(parts: Ring[]): Ring[] {
  const key = (p: [number, number]) => `${p[0]},${p[1]}`
  const left = parts.filter((r) => r.length > 1 && !closed(r)); const out = parts.filter(closed)
  while (left.length) {
    let ring = left.pop()!
    for (let grew = true; grew && !closed(ring);) {
      grew = false; const end = key(ring[ring.length - 1])
      const i = left.findIndex((r) => key(r[0]) === end || key(r[r.length - 1]) === end)
      if (i >= 0) { const [n] = left.splice(i, 1); ring = ring.concat((key(n[0]) === end ? n : [...n].reverse()).slice(1)); grew = true }
    }
    out.push(ring)
  }
  return out
}

/** Text always goes in via textContent (never parsed as HTML), even though this data ships with the app. */
const textEl = (t: string, cls?: string) => { const e = document.createElement('div'); e.textContent = t; if (cls) e.className = cls; return e }

export async function addCityBasemap(map: L.Map, paneName: string, alive: () => boolean): Promise<() => void> {
  const d = (await import('@/data/hyderabad-basemap.json')).default as Data
  if (!alive()) return () => undefined
  const renderer = L.canvas({ pane: paneName, padding: 0.4 })
  const ll = (r: Ring) => r.map(([x, y]) => [y, x] as [number, number])
  const base = { pane: paneName, renderer, interactive: false } as const
  const group = L.layerGroup()

  type Polys = L.LatLngExpression[][][]
  const polys = (rings: Ring[]) => rings.filter(closed).map((r) => [ll(r)]) as unknown as Polys
  const green = L.polygon(polys(d.green.map(([, r]) => r)), { ...base, stroke: false, fillColor: '#c8e6c3', fillOpacity: 1 })
  const areas = stitch(d.water.filter(([k]) => k === 'a').map(([, r]) => r))
  const waterArea = L.polygon(polys(areas), { ...base, stroke: false, fillColor: '#a5d2f5', fillOpacity: 1 })
  const waterLines = L.polyline([...d.water.filter(([k]) => k === 'l').map(([, r]) => r), ...areas.filter((r) => !closed(r))].map(ll), { ...base, color: '#a5d2f5', weight: 2.5 })
  const minorEdge = L.polyline(d.minor.map(ll), { ...base, color: '#d3d6da', weight: 6 })
  const minor = L.polyline(d.minor.map(ll), { ...base, color: '#ffffff', weight: 1.6 })
  const byClass = new Map<string, Ring[]>(); for (const [c, , r] of d.roads) { const k = c in CLASS ? c : 'ter'; byClass.set(k, [...(byClass.get(k) ?? []), r]) }
  const present = ORDER.filter((k) => byClass.has(k))
  // all outlines first, then all fills, so junctions merge cleanly
  const casings = present.map((k) => L.polyline(byClass.get(k)!.map(ll), { ...base, color: CLASS[k].edge, lineCap: 'round', lineJoin: 'round', opacity: 1 }))
  const majors = present.map((k) => L.polyline(byClass.get(k)!.map(ll), { ...base, color: CLASS[k].fill, lineCap: 'round', lineJoin: 'round', opacity: 1 }))
  group.addLayer(green).addLayer(waterArea).addLayer(waterLines); casings.forEach((c) => group.addLayer(c)); majors.forEach((m) => group.addLayer(m))

  // Labels and points of interest: only what is on screen, most important first, never on top of each other.
  const longest = new Map<string, Ring>(); for (const [, n, r] of d.roads) if (n && r.length > (longest.get(n)?.length ?? 0)) longest.set(n, r)
  const rank: Record<string, number> = { city: 0, town: 1, suburb: 2, quarter: 3, neighbourhood: 4 }
  const places = [...d.places].sort((a, b) => (rank[a[3]] ?? 5) - (rank[b[3]] ?? 5))
  const names = L.layerGroup().addTo(map)
  const drawNames = () => {
    names.clearLayers(); const z = map.getZoom(); if (z < 10) return
    const view = map.getBounds(); const used: [number, number, number, number][] = []
    /** reserve a screen box; false if something more important is already there */
    const claim = (lat: number, lng: number, w: number, h: number) => {
      if (!view.contains([lat, lng])) return false
      const p = map.latLngToContainerPoint([lat, lng]); const box: [number, number, number, number] = [p.x - w / 2, p.y - h / 2, p.x + w / 2, p.y + h / 2]
      if (used.some((u) => box[0] < u[2] && box[2] > u[0] && box[1] < u[3] && box[3] > u[1])) return false
      used.push(box); return true
    }
    const text = (lat: number, lng: number, n: string, cls: string, px: number) => { if (claim(lat, lng, n.length * px + 18, 22)) L.marker([lat, lng], { interactive: false, keyboard: false, icon: L.divIcon({ className: cls, html: textEl(n), iconSize: [0, 0] }) }).addTo(names) }
    const maxRank = z >= 15 ? 4 : z >= 13 ? 3 : 2
    for (const [x, y, n, p] of places) if ((rank[p] ?? 5) <= maxRank) text(y, x, n, `rl-place rl-place-${p}`, p === 'city' || p === 'town' ? 10 : 6.5)
    if (z >= 15) for (const [lat, lng, n, k] of d.poi) if (claim(lat, lng, 48, 48)) L.marker([lat, lng], { keyboard: false, title: n, icon: L.divIcon({ className: '', html: textEl(k === 'hospital' ? 'H' : k === 'police' ? 'P' : 'F', `rl-poi rl-poi-${k}`), iconSize: [18, 18], iconAnchor: [9, 9] }) }).bindTooltip(popupElement([n])).addTo(names)
    if (z >= 15) for (const [n, r] of longest) { const [x, y] = r[Math.floor(r.length / 2)]; text(y, x, n, 'rl-road', 5.5) }
  }

  const sync = () => {
    const z = map.getZoom()
    for (const [layer, on] of [[minor, z >= 13], [minorEdge, z >= 15]] as const) { const has = map.hasLayer(layer); if (on && !has) map.addLayer(layer); else if (!on && has) map.removeLayer(layer) }
    const k = z >= 16 ? 2.4 : z >= 15 ? 1.8 : z >= 13 ? 1 : z >= 12 ? 0.75 : z >= 11 ? 0.55 : 0.4
    present.forEach((c, i) => { casings[i].setStyle({ weight: CLASS[c].w * k + (z >= 12 ? 1.8 : 0.9) }); majors[i].setStyle({ weight: CLASS[c].w * k }) })
    minorEdge.setStyle({ weight: z >= 16 ? 7.5 : 4.5 })
    minor.setStyle({ weight: z >= 16 ? 5.5 : z >= 15 ? 3 : z >= 14 ? 2 : 1.3 })
    // stacking order after layers are re-added: small roads sit under the main ones
    if (map.hasLayer(minor)) { minor.bringToBack(); if (map.hasLayer(minorEdge)) minorEdge.bringToBack(); waterLines.bringToBack(); waterArea.bringToBack(); green.bringToBack() }
  }
  group.addTo(map); sync(); drawNames(); map.on('zoomend', sync); map.on('moveend', drawNames)
  return () => { map.off('zoomend', sync); map.off('moveend', drawNames); map.removeLayer(names); map.removeLayer(group); map.removeLayer(minor); map.removeLayer(minorEdge) }
}
