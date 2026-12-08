import { useEffect, useRef } from 'react'
import 'leaflet/dist/leaflet.css'
import L from 'leaflet'
import 'leaflet.markercluster'
import { LocalTileLayer } from '@/services/maps/tiles'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { viewCoverage } from '@/services/maps/coverage'
import { useState } from 'react'
import { GOOGLE_MAPS_KEY, ONLINE_TILES } from '@/config'
import { ONLINE_LAYERS, onlineLayer, effectiveLayer, tilesLookDead, type MapLayerChoice } from '@/services/maps/onlineLayers'
import { addWorldBasemap } from '@/services/maps/worldBasemap'
import { cityLabel, findCity } from '@/services/maps/cities'
import { WORLD_CITIES } from '@/data/worldCities'
import { getSetting, setSetting } from '@/database/settings'
import { preferGoogle, onGoogleFailure, googleRefused } from '@/services/maps/google'
import { GoogleMapView } from './GoogleMapView'
import { SEV_COLOR } from '@/components/ui'
import type { Severity } from '@/types'

export interface MapMarker { id: string; lat: number; lng: number; kind: 'emergency' | 'team' | 'shelter' | 'hospital' | 'node' | 'command' | 'self' | 'target'; label: string; /** plain-text lines: first is the title. Rendered with textContent only — never as HTML. */ popup?: string[]; severity?: Severity; onClick?: () => void }
export const KIND_COLOR = { team: '#22c55e', shelter: '#22d3ee', hospital: '#f4f1ee', node: '#8b5cf6', command: '#ff5a2c', self: '#60a5fa', target: '#ff5a2c' } as const
/** DOM construction with textContent only: marker/zone text comes from the network and imported files and must never be parsed as HTML. */
export function popupElement(lines: string[]): HTMLElement {
  const d = document.createElement('div'); const t = document.createElement('b'); t.textContent = lines[0] ?? ''; d.append(t)
  for (const l of lines.slice(1)) d.append(document.createElement('br'), document.createTextNode(l))
  return d
}
const icon = (m: MapMarker) => {
  const c = m.kind === 'emergency' ? SEV_COLOR[m.severity ?? 'LOW'] : KIND_COLOR[m.kind as keyof typeof KIND_COLOR]
  const el = document.createElement('div'); el.className = 'rl-pin'; el.style.background = c; el.title = m.label
  if (m.kind === 'shelter' || m.kind === 'hospital') el.style.borderRadius = '4px'
  return L.divIcon({ className: '', html: el, iconSize: [18, 18], iconAnchor: [9, 9] })
}
export interface MapViewProps { markers: MapMarker[]; center?: [number, number]; zoom?: number; route?: [number, number][]; showZones?: boolean; className?: string; follow?: string; onMapClick?: (lat: number, lng: number) => void; /** corners of a danger area being drawn */ draft?: [number, number][] }

/** The bundled street basemap covers Hyderabad: open at street level there, at region level elsewhere. */
export const inCity = (p?: [number, number]) => !!p && p[0] >= 17.3 && p[0] <= 17.5 && p[1] >= 78.33 && p[1] <= 78.6
/**
 * Three tiers: optional online tiles (street / satellite / dark) while connected, the bundled whole-world overview and city
 * streets offline, and imported .pmtiles or tile packs for street detail anywhere. Offline never makes a network request.
 * Google Maps is used instead only if the owner configured a key.
 */
export function MapView(props: MapViewProps) {
  const [online, setOnline] = useState(() => navigator.onLine)
  const [failed, setFailed] = useState(googleRefused)
  useEffect(() => {
    const on = () => { setOnline(true); setFailed(googleRefused()) }, off = () => setOnline(false)
    addEventListener('online', on); addEventListener('offline', off)
    const stop = onGoogleFailure(() => setFailed(true))
    return () => { removeEventListener('online', on); removeEventListener('offline', off); stop() }
  }, [])
  const [tilesFailed, setTilesFailed] = useState(false)
  useEffect(() => { if (!online) setTilesFailed(false) }, [online]) // try again after the next reconnect
  const [choice, setChoice] = useState<MapLayerChoice>('street')
  useEffect(() => { void getSetting<MapLayerChoice>('map.layer', 'street').then(setChoice).catch(() => undefined) }, [])
  const layer = effectiveLayer(choice, { allowed: ONLINE_TILES, online, failed: tilesFailed })
  if (preferGoogle(GOOGLE_MAPS_KEY, online, failed)) return <GoogleMapView {...props} apiKey={GOOGLE_MAPS_KEY} onFail={() => setFailed(true)} />
  const pick = (c: MapLayerChoice) => { setTilesFailed(false); setChoice(c); void setSetting('map.layer', c).catch(() => undefined) }
  const picker = (
    <label className="absolute top-2 right-2 z-[600] flex items-center gap-1.5 rounded-lg bg-black/75 px-2 py-1 text-[11px] text-white">
      <span className="sr-only">Map layer</span>
      <select aria-label="Map layer" className="bg-transparent text-[11px] outline-none [&>option]:text-black" value={ONLINE_TILES && online && !tilesFailed ? choice : 'offline'} onChange={(e) => pick(e.target.value as MapLayerChoice)}>
        {ONLINE_TILES && online && ONLINE_LAYERS.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
        <option value="offline">Offline map</option>
      </select>
      {tilesFailed && <button className="underline" onClick={() => setTilesFailed(false)}>online tiles unreachable, retry</button>}
    </label>)
  return (
    <div className={`relative flex flex-col ${props.className ?? 'h-96'}`}>
      <LeafletMapView key={layer} {...props} className="min-h-0 flex-1" layer={layer} onWorldFail={() => setTilesFailed(true)} />
      {picker}
    </div>)
}
function LeafletMapView({ markers, center, zoom, route, showZones = true, className, onMapClick, draft, layer, onWorldFail }: MapViewProps & { layer: MapLayerChoice; onWorldFail: () => void }) {
  const world = layer !== 'offline'
  const draftLayer = useRef<L.LayerGroup | null>(null)
  const el = useRef<HTMLDivElement>(null)
  const map = useRef<L.Map | null>(null)
  const cluster = useRef<L.MarkerClusterGroup | null>(null)
  const places = useRef<L.MarkerClusterGroup | null>(null) // shelters and hospitals: grouped apart, so an incident is never hidden among them
  const zones = useRef<L.LayerGroup | null>(null)
  const line = useRef<L.Polyline | null>(null)
  const clickRef = useRef(onMapClick); clickRef.current = onMapClick
  const zoneRows = useLive(() => getDb().disasterZones.toArray(), [])
  const pkgs = useLive(() => getDb().mapPackages.toArray(), [])

  useEffect(() => {
    if (!el.current || map.current) return
    // Start where the data is: explicit centre, else the first marker, else the city with bundled streets.
    const start: [number, number] | undefined = center ?? (markers[0] ? [markers[0].lat, markers[0].lng] : undefined)
    const m = L.map(el.current, { center: start ?? [17.4, 78.48], zoom: start ? (zoom ?? (inCity(start) ? 13 : 7)) : (zoom ?? 11), minZoom: 1, zoomControl: true, attributionControl: true, preferCanvas: true, worldCopyJump: true })
    m.attributionControl.setPrefix(false).addAttribution('© OpenStreetMap contributors') // required by the data licence (ODbL); plain text, no link
    // imported .pmtiles packs draw above the bundled overview and city streets, below markers
    m.createPane('packs'); m.getPane('packs')!.style.zIndex = '180'
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(m)
    // Offline basemap: bundled country outlines (no network). Detailed imported tiles draw on top of it.
    m.createPane('basemap'); m.getPane('basemap')!.style.zIndex = '150'
    if (world) {
      let loaded = 0, errors = 0
      const o = onlineLayer(layer)
      m.attributionControl.addAttribution(o.attribution)
      L.tileLayer(o.url, { pane: 'basemap', maxZoom: o.maxZoom, ...(o.subdomains ? { subdomains: o.subdomains } : {}), referrerPolicy: 'strict-origin-when-cross-origin' })
        .on('tileload', () => { loaded++ }).on('tileerror', () => { if (tilesLookDead(loaded, ++errors)) onWorldFail() }).addTo(m) // "online" but unreachable: fall back
    }
    if (!world) void addWorldBasemap(m, 'basemap', () => map.current === m).catch(() => undefined)
    // Street-level basemap from the bundled OpenStreetMap extract (city of Hyderabad). Drawn above the country outlines, below markers.
    let stopCity: (() => void) | undefined
    if (!world) void import('@/services/maps/cityBasemap').then(({ addCityBasemap }) => addCityBasemap(m, 'basemap', () => map.current === m)).then((stop) => { stopCity = stop }).catch(() => undefined)
    // Graticule: labelled latitude/longitude lines so the map is readable and navigable at any zoom, with or without imported tiles.
    const grid = L.layerGroup().addTo(m)
    const drawGrid = () => {
      grid.clearLayers(); const sz = m.getSize(); if (sz.x < 20 || sz.y < 20) return // not laid out yet (or hidden): nothing sensible to draw
      const b = m.getBounds(); const span = Math.max(b.getNorth() - b.getSouth(), (b.getEast() - b.getWest()) / 1.6)
      if (!Number.isFinite(span) || span <= 0 || m.getZoom() >= 10 || world) return // street level: no graticule, like a normal street map
      const step = [60, 30, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01, 0.005, 0.002, 0.001].find((s) => span / s <= 7) ?? 60
      let n = 0
      const dec = step >= 1 ? 0 : Math.min(3, Math.ceil(-Math.log10(step)))
      const style = { color: '#3c4043', weight: 1, opacity: 0.12, interactive: false } as L.PolylineOptions
      const label = (lat: number, lng: number, text: string, anchor: [number, number]) => L.marker([lat, lng], { interactive: false, icon: L.divIcon({ className: 'rl-grid-label', html: text, iconSize: [0, 0], iconAnchor: anchor }) }).addTo(grid)
      for (let lat = Math.ceil(b.getSouth() / step) * step; lat <= b.getNorth() && n++ < 40; lat += step) { if (Math.abs(lat) > 85) continue; L.polyline([[lat, b.getWest()], [lat, b.getEast()]], style).addTo(grid); label(lat, b.getWest() + (b.getEast() - b.getWest()) * 0.01, `${Math.abs(lat).toFixed(dec)}°${lat < 0 ? 'S' : 'N'}`, [0, 12]) }
      n = 0
      for (let lng = Math.ceil(b.getWest() / step) * step; lng <= b.getEast() && n++ < 80; lng += step) { L.polyline([[b.getSouth(), lng], [b.getNorth(), lng]], style).addTo(grid); label(b.getNorth() - (b.getNorth() - b.getSouth()) * 0.02, lng, `${Math.abs(lng).toFixed(dec)}°${lng < 0 ? 'W' : 'E'}`, [-4, 0]) }
    }
    m.on('moveend zoomend resize', drawGrid); drawGrid()
    new LocalTileLayer({ tileSize: 256, maxZoom: 19, keepBuffer: 2 }).addTo(m)
    places.current = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 50, disableClusteringAtZoom: 17 }); m.addLayer(places.current)
    cluster.current = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 40, disableClusteringAtZoom: 17 }); m.addLayer(cluster.current)
    zones.current = L.layerGroup().addTo(m)
    draftLayer.current = L.layerGroup().addTo(m)
    m.on('click', (e) => clickRef.current?.(e.latlng.lat, e.latlng.lng))
    map.current = m
    setTimeout(() => { if (map.current === m) m.invalidateSize() }, 50) // not if already unmounted
    return () => { stopCity?.(); m.remove(); map.current = null }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  useEffect(() => { if (center && map.current) map.current.setView(center, Math.max(map.current.getZoom(), zoom ?? (inCity(center) ? 13 : 7))) }, [center?.[0], center?.[1]]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const c = cluster.current, p = places.current; if (!c || !p) return
    c.clearLayers(); p.clearLayers()
    for (const mk of markers) {
      const place = mk.kind === 'shelter' || mk.kind === 'hospital'
      const l = L.marker([mk.lat, mk.lng], { icon: icon(mk), title: mk.label, zIndexOffset: place ? 0 : 1000 })
      if (mk.popup) l.bindPopup(popupElement(mk.popup))
      if (mk.onClick) l.on('click', mk.onClick)
      ;(place ? p : c).addLayer(l)
    }
  }, [markers])
  useEffect(() => {
    const g = zones.current; if (!g) return
    g.clearLayers()
    if (showZones) for (const z of (zoneRows ?? []).filter((x) => !x.removed)) L.geoJSON({ type: 'Feature', properties: {}, geometry: z.geojson } as GeoJSON.Feature, { style: { color: '#ef4444', weight: z.live ? 2.5 : 1.5, fillColor: '#ef4444', fillOpacity: z.live ? 0.22 : 0.12, dashArray: z.live ? undefined : '4 4' } }).bindTooltip(popupElement([`${z.name} (${z.kind.replace(/_/g, ' ').toLowerCase()})`])).addTo(g)
    for (const p of pkgs ?? []) if (p.roadGeoJson) L.geoJSON(p.roadGeoJson, { style: { color: '#6b625b', weight: 2, opacity: 0.8 } }).addTo(g)
  }, [zoneRows, pkgs, showZones])
  useEffect(() => {
    const m = map.current; if (!m) return
    line.current?.remove(); line.current = null
    if (route && route.length > 1) line.current = L.polyline(route, { color: '#ff7a4d', weight: 4, dashArray: undefined }).addTo(m)
  }, [route])

  const mapPacks = (pkgs ?? []).filter((p) => p.kind === 'PMTILES')
  const packIds = mapPacks.map((p) => p.id).join(',')
  useEffect(() => {
    const m = map.current; if (!m || world || !packIds) return
    let alive = true; const added: L.Layer[] = []
    void import('@/services/maps/packLayer').then(async ({ createPackLayer }) => {
      for (const p of mapPacks) {
        const l = await createPackLayer(p, 'packs').catch(() => null)
        if (!l || !alive || map.current !== m) continue
        l.addTo(m); added.push(l)
        if (p.bounds && !center && !markers.length) m.fitBounds([[p.bounds[0], p.bounds[1]], [p.bounds[2], p.bounds[3]]])
      }
    })
    return () => { alive = false; if (map.current === m) added.forEach((l) => m.removeLayer(l)) }
  }, [packIds, world]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const g = draftLayer.current; if (!g) return
    el.current?.classList.toggle('rl-drawing', !!draft) // while drawing, a tap marks a corner even on top of a marker or area
    g.clearLayers()
    if (!draft?.length) return
    if (draft.length > 2) L.polygon(draft, { color: '#b91c1c', weight: 2, dashArray: '6 4', fillOpacity: 0.2, interactive: false }).addTo(g)
    else if (draft.length === 2) L.polyline(draft, { color: '#b91c1c', weight: 2, dashArray: '6 4', interactive: false }).addTo(g)
    for (const p of draft) L.circleMarker(p, { radius: 4, color: '#b91c1c', fillOpacity: 1, interactive: false }).addTo(g)
  }, [draft])
  const [cov, setCov] = useState<{ ratio: number; zoom: number } | null>(null)
  useEffect(() => {
    const m = map.current; if (!m) return
    const update = () => { const b = m.getBounds(); void viewCoverage({ south: b.getSouth(), west: b.getWest(), north: b.getNorth(), east: b.getEast() }, m.getZoom()).then(setCov).catch(() => undefined) }
    update(); m.on('moveend', update); return () => { m.off('moveend', update) }
  }, [pkgs])
  // The "no detail here" note is only useful when looking beyond the bundled city.
  const [outside, setOutside] = useState(false)
  useEffect(() => {
    const m = map.current; if (!m) return
    const check = () => { const c = m.getCenter(); setOutside(!inCity([c.lat, c.lng])) }
    check(); m.on('moveend', check); return () => { m.off('moveend', check) }
  }, [])
  // Offline: jump to a city anywhere in the world, or see the whole world at once.
  const [query, setQuery] = useState('')
  const goTo = (text: string) => {
    setQuery(text)
    const exact = WORLD_CITIES.find((c) => cityLabel(c) === text)
    if (exact) map.current?.setView([exact.lat, exact.lng], inCity([exact.lat, exact.lng]) ? 12 : 7)
  }
  const hasTiles = pkgs?.some((p) => p.kind === 'TILES')
  const zoomedToTiles = useRef(false)
  useEffect(() => {
    // Imported tiles exist and the caller did not pick a zoom: go to street level (on the package when there is no better centre).
    const mm = map.current; const pk = pkgs?.find((p) => p.kind === 'TILES'); if (!hasTiles || !pk || zoomedToTiles.current || zoom !== undefined || !mm) return
    const z = Math.min(pk.maxZoom ?? 14, Math.max(pk.minZoom ?? 0, 14))
    if (center || markers.length) { zoomedToTiles.current = true; mm.setView(center ?? [markers[0].lat, markers[0].lng], Math.max(mm.getZoom(), z)) } else if (pk.bounds) { zoomedToTiles.current = true; mm.setView([(pk.bounds[0] + pk.bounds[2]) / 2, (pk.bounds[1] + pk.bounds[3]) / 2], z) } else { zoomedToTiles.current = true; mm.setView([17.385, 78.4867], z) } // legacy default view when a package carries no bounds
  }, [pkgs, markers.length, center?.[0]]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className={`relative overflow-hidden rounded-2xl border border-line ${className ?? 'h-96'}`}>
      <div ref={el} className="absolute inset-0" role="application" aria-label="Offline map" />
      {!world && <form className="absolute top-2 left-12 z-[600] flex gap-1" onSubmit={(e) => { e.preventDefault(); const c = findCity(query); if (c) goTo(cityLabel(c)) }}>
        <input aria-label="Find a city" list="rl-cities" value={query} onChange={(e) => goTo(e.target.value)} placeholder="Find a city" className="w-32 rounded-lg bg-black/75 px-2 py-1 text-[11px] text-white placeholder:text-white/60 outline-none sm:w-44" />
        <datalist id="rl-cities">{WORLD_CITIES.map((c) => <option key={cityLabel(c)} value={cityLabel(c)} />)}</datalist>
        <button type="button" className="rounded-lg bg-black/75 px-2 py-1 text-[11px] text-white" onClick={() => map.current?.setView([22, 30], 2)}>World</button>
      </form>}
      {!world && pkgs && !hasTiles && !mapPacks.length && outside && <div className="pointer-events-none absolute bottom-2 left-2 z-[500] max-w-[70%] rounded-lg bg-black/70 px-2.5 py-1.5 text-xs text-muted">Offline map: world countries, major cities and Hyderabad streets are built in. For streets elsewhere, import a .pmtiles pack in Settings → Offline maps.</div>}
      {hasTiles && cov && <div role="status" className={`pointer-events-none absolute bottom-2 left-2 z-[500] rounded-lg bg-black/70 px-2 py-1 text-[11px] ${cov.ratio >= 0.95 ? 'text-green-300' : cov.ratio > 0 ? 'text-yellow-200' : 'text-red-300'}`}>Offline tile coverage in view (z{cov.zoom}): {Math.round(cov.ratio * 100)}%{cov.ratio === 0 ? ' — no tiles here' : ''}</div>}
    </div>)
}
