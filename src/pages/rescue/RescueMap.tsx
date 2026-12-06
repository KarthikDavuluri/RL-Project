import { useMemo } from 'react'
import { useSearchParams } from 'react-router-dom'
import { MapView, type MapMarker } from '@/components/maps/MapView'
import { useAllEmergencies, useShelters, useHospitals, useTeams } from '@/hooks/useData'
import { useMyAssignments, useTeamPosition } from './shared'
import { effectiveSeverity } from '@/types'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { RoadGraph } from '@/services/maps/routing'
import { bearing, compass, formatDistance } from '@/utils/geo'
import { Notice } from '@/components/ui'

export default function RescueMap() {
  const [sp] = useSearchParams(); const gps = useTeamPosition()
  const asg = useMyAssignments(), ems = useAllEmergencies(), sh = useShelters(), ho = useHospitals(), teams = useTeams()
  const pkgs = useLive(() => getDb().mapPackages.toArray(), [])
  const target = asg?.find((a) => a.id === sp.get('a'))?.emergency ?? asg?.find((a) => a.status !== 'REJECTED' && a.status !== 'COMPLETED')?.emergency
  const route = useMemo(() => {
    if (!gps.fix || !target) return null
    const g = new RoadGraph({ type: 'FeatureCollection', features: (pkgs ?? []).flatMap((p) => p.roadGeoJson?.features ?? []) })
    return g.shortest({ lat: gps.fix.lat, lng: gps.fix.lng }, target)
  }, [gps.fix?.lat, gps.fix?.lng, target?.id, pkgs])
  const markers = useMemo<MapMarker[]>(() => [
    ...(gps.fix ? [{ id: 'me', lat: gps.fix.lat, lng: gps.fix.lng, kind: 'self' as const, label: 'Your team' }] : []),
    ...(ems ?? []).filter((e) => e.status !== 'RESOLVED').map((e) => ({ id: e.id, lat: e.lat, lng: e.lng, kind: 'emergency' as const, severity: effectiveSeverity(e), label: e.name, popup: [e.name, e.category, `${e.peopleAffected} people`] })),
    ...(sh ?? []).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, kind: 'shelter' as const, label: s.name })), ...(ho ?? []).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, kind: 'hospital' as const, label: s.name })),
    ...(teams ?? []).filter((t) => t.lat !== undefined && t.userId).map((t) => ({ id: t.id, lat: t.lat!, lng: t.lng!, kind: 'team' as const, label: t.name })),
  ], [gps.fix?.lat, gps.fix?.lng, ems, sh, ho, teams])
  return (
    <div className="mx-auto flex h-full min-h-[480px] max-w-6xl flex-col gap-3"><div className="flex flex-wrap items-end justify-between gap-2"><h1 className="text-2xl font-semibold">Offline map &amp; navigation</h1><div className="flex flex-wrap gap-3 text-xs text-muted">{([['Emergency', '#ef4444'], ['Your team', '#60a5fa'], ['Other teams', '#22c55e'], ['Shelter', '#22d3ee'], ['Hospital', '#f4f1ee']] as const).map(([l, c]) => <span key={l} className="flex items-center gap-1.5"><i className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />{l}</span>)}</div></div>
      {target && route && <Notice tone={route.kind === 'ROAD' ? 'ok' : 'warn'}>To {target.name}: {formatDistance(route.distanceM)} {route.kind === 'ROAD' ? 'by imported roads' : `straight line, bearing ${compass(bearing(gps.fix!, target))}`}. {route.note}</Notice>}
      {target && !gps.fix && <Notice tone="warn">Waiting for GPS to compute route.</Notice>}
      <MapView className="h-[62vh] min-h-[380px] flex-1" markers={markers} center={target ? [target.lat, target.lng] : gps.fix ? [gps.fix.lat, gps.fix.lng] : undefined} route={route?.path.map((p) => [p.lat, p.lng])} /></div>)
}
