import { useMemo } from 'react'
import { MapView, type MapMarker } from './MapView'
import { useHospitals, useTeams } from '@/hooks/useData'
import type { Shelter } from '@/types'

/** Compact map card for dashboards: own position plus whatever shelters / hospitals / teams are known locally. */
export function MiniMap({ pos, shelters, extra = [], className }: { pos?: { lat: number; lng: number; accuracy: number } | null; shelters?: Shelter[]; extra?: MapMarker[]; className?: string }) {
  const hospitals = useHospitals(), teams = useTeams()
  const markers = useMemo<MapMarker[]>(() => [
    ...(pos ? [{ id: 'me', lat: pos.lat, lng: pos.lng, kind: 'self' as const, label: 'You', popup: ['You', `±${Math.round(pos.accuracy)} m`] }] : []),
    ...(shelters ?? []).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, kind: 'shelter' as const, label: s.name, popup: [s.name, 'Shelter'] })),
    ...(hospitals ?? []).map((h) => ({ id: h.id, lat: h.lat, lng: h.lng, kind: 'hospital' as const, label: h.name, popup: [h.name, 'Hospital'] })),
    ...(teams ?? []).filter((t) => t.lat !== undefined).map((t) => ({ id: t.id, lat: t.lat!, lng: t.lng!, kind: 'team' as const, label: t.name, popup: [t.name, 'Rescue team'] })),
    ...extra,
  ], [pos?.lat, pos?.lng, shelters, hospitals, teams, extra])
  return <MapView className={className ?? 'h-64'} markers={markers} center={pos ? [pos.lat, pos.lng] : undefined} />
}
