import { useMemo } from 'react'
import { MapView, type MapMarker } from '@/components/maps/MapView'
import { useGeolocation, lastKnownFix } from '@/hooks/useGeolocation'
import { useHospitals, useMyEmergencies, useShelters, useTeams } from '@/hooks/useData'
import { effectiveSeverity } from '@/types'

export default function CitizenMap() {
  const gps = useGeolocation(); const pos = gps.fix ?? lastKnownFix()
  const shelters = useShelters(), hospitals = useHospitals(), mine = useMyEmergencies(), teams = useTeams()
  const markers = useMemo<MapMarker[]>(() => [
    ...(pos ? [{ id: 'me', lat: pos.lat, lng: pos.lng, kind: 'self' as const, label: 'You', popup: ['You', `±${Math.round(pos.accuracy)} m`] }] : []),
    ...(shelters ?? []).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, kind: 'shelter' as const, label: s.name, popup: [s.name, `Shelter${s.capacity ? ` · capacity ${s.capacity}` : ''}`] })),
    ...(hospitals ?? []).map((h) => ({ id: h.id, lat: h.lat, lng: h.lng, kind: 'hospital' as const, label: h.name, popup: [h.name, 'Hospital'] })),
    ...(mine ?? []).filter((e) => e.status !== 'RESOLVED').map((e) => ({ id: e.id, lat: e.lat, lng: e.lng, kind: 'emergency' as const, severity: effectiveSeverity(e), label: 'My SOS', popup: ['My SOS', e.id] })),
    ...(teams ?? []).filter((t) => t.lat !== undefined).map((t) => ({ id: t.id, lat: t.lat!, lng: t.lng!, kind: 'team' as const, label: t.name })),
  ], [pos?.lat, pos?.lng, shelters, hospitals, mine, teams])
  return (<div className="mx-auto flex h-full max-w-6xl flex-col gap-3"><h1 className="text-2xl font-semibold">Map</h1><MapView className="min-h-[60vh] flex-1" markers={markers} center={pos ? [pos.lat, pos.lng] : undefined} /></div>)
}
