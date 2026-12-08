/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useRef, useState } from 'react'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { SEV_COLOR } from '@/components/ui'
import { loadGoogleMaps } from '@/services/maps/google'
import { popupElement, inCity, KIND_COLOR, type MapViewProps } from './MapView'

/** Online map: same markers, route, zones and click handling as the offline map, drawn on Google Maps. */
export function GoogleMapView({ markers, center, zoom, route, showZones = true, className, onMapClick, apiKey, onFail }: MapViewProps & { apiKey: string; onFail: () => void }) {
  const el = useRef<HTMLDivElement>(null)
  const [api, setApi] = useState<{ maps: any; map: any } | null>(null)
  const clickRef = useRef(onMapClick); clickRef.current = onMapClick
  const zoneRows = useLive(() => getDb().disasterZones.toArray(), [])

  useEffect(() => {
    let alive = true
    loadGoogleMaps(apiKey).then((maps) => {
      if (!alive || !el.current) return
      const start = center ?? (markers[0] ? [markers[0].lat, markers[0].lng] as [number, number] : undefined)
      const map = new maps.Map(el.current, { center: { lat: start?.[0] ?? 17.4, lng: start?.[1] ?? 78.48 }, zoom: zoom ?? (start ? (inCity(start) ? 13 : 7) : 11), streetViewControl: false, mapTypeControl: false, clickableIcons: false })
      map.addListener('click', (e: any) => clickRef.current?.(e.latLng.lat(), e.latLng.lng()))
      setApi({ maps, map })
    }).catch(() => { if (alive) onFail() })
    return () => { alive = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (api && center) api.map.panTo({ lat: center[0], lng: center[1] }) }, [api, center?.[0], center?.[1]]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!api) return
    const info = new api.maps.InfoWindow()
    const drawn = markers.map((m) => {
      const color = m.kind === 'emergency' ? SEV_COLOR[m.severity ?? 'LOW'] : KIND_COLOR[m.kind as keyof typeof KIND_COLOR]
      const pin = new api.maps.Marker({ map: api.map, position: { lat: m.lat, lng: m.lng }, title: m.label, icon: { path: api.maps.SymbolPath.CIRCLE, scale: 8, fillColor: color, fillOpacity: 1, strokeColor: '#202124', strokeWeight: 2 } })
      // text only, never HTML: marker text can come from the network
      pin.addListener('click', () => { if (m.popup) { info.setContent(popupElement(m.popup)); info.open({ map: api.map, anchor: pin }) } m.onClick?.() })
      return pin
    })
    return () => { info.close(); drawn.forEach((p) => p.setMap(null)) }
  }, [api, markers])
  useEffect(() => {
    if (!api || !showZones) return
    const layers = (zoneRows ?? []).filter((z) => !z.removed).map((z) => { const data = new api.maps.Data({ map: api.map }); data.addGeoJson({ type: 'Feature', properties: {}, geometry: z.geojson }); data.setStyle({ strokeColor: '#ef4444', strokeWeight: 1.5, fillColor: '#ef4444', fillOpacity: 0.12 }); return data })
    return () => layers.forEach((l) => l.setMap(null))
  }, [api, zoneRows, showZones])
  useEffect(() => {
    if (!api || !route || route.length < 2) return
    const line = new api.maps.Polyline({ map: api.map, path: route.map(([lat, lng]) => ({ lat, lng })), strokeColor: '#ff5a2c', strokeWeight: 4 })
    return () => line.setMap(null)
  }, [api, route])

  return (
    <div className={`relative overflow-hidden rounded-2xl border border-line ${className ?? 'h-96'}`}>
      <div ref={el} className="absolute inset-0 text-black" role="application" aria-label="Online map (Google)" />
      {!api && <div className="pointer-events-none absolute inset-0 grid place-items-center text-sm text-muted">Loading online map…</div>}
    </div>)
}
