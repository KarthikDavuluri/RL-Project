import { useMemo, useState } from 'react'
import { Stat, Card, CardTitle, SeverityBadge, StatusBadge, Empty } from '@/components/ui'
import { MapView, type MapMarker } from '@/components/maps/MapView'
import { IncidentPanel } from '@/components/emergency/IncidentPanel'
import { useAllEmergencies, useTeams, useNodes, useShelters, useHospitals } from '@/hooks/useData'
import { useApp } from '@/app/AppProvider'
import { CATEGORY_LABEL, effectiveSeverity, SEVERITY_RANK } from '@/types'
import { timeAgo } from '@/utils/format'
import { Link } from 'react-router-dom'
import { OverdueTeams } from '@/components/rescue/CheckIn'

export function useCommandMarkers(onPick?: (id: string) => void): MapMarker[] {
  const ems = useAllEmergencies(), teams = useTeams(), nodes = useNodes(), sh = useShelters(), ho = useHospitals()
  return useMemo(() => [
    ...(ems ?? []).filter((e) => e.status !== 'RESOLVED').map((e) => ({ id: e.id, lat: e.lat, lng: e.lng, kind: 'emergency' as const, severity: effectiveSeverity(e), label: `${e.name} — ${CATEGORY_LABEL[e.category]}`, onClick: () => onPick?.(e.id) })),
    ...(teams ?? []).filter((t) => t.lat !== undefined).map((t) => ({ id: t.id, lat: t.lat!, lng: t.lng!, kind: 'team' as const, label: `${t.name} (${t.availability.toLowerCase()})`, popup: [t.name, t.availability] })),
    ...(nodes ?? []).filter((n) => n.lat !== undefined && n.lng !== undefined && (n.type === 'RELAY' || n.type === 'COMMAND_CENTER')).map((n) => ({ id: n.id, lat: n.lat!, lng: n.lng!, kind: n.type === 'COMMAND_CENTER' ? 'command' as const : 'node' as const, label: `${n.name} (${n.type})`, popup: [n.name, `${n.type} · ${n.state}`] })),
    ...(sh ?? []).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, kind: 'shelter' as const, label: s.name, popup: [s.name, 'Shelter'] })),
    ...(ho ?? []).map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, kind: 'hospital' as const, label: s.name, popup: [s.name, 'Hospital'] })),
  ], [ems, teams, nodes, sh, ho, onPick])
}
export default function Dashboard() {
  const { snapshot } = useApp(); const ems = useAllEmergencies() ?? [], teams = useTeams() ?? []
  const [sel, setSel] = useState<string | null>(null)
  const markers = useCommandMarkers(setSel)
  const active = ems.filter((e) => e.status !== 'RESOLVED')
  const m = {
    total: ems.length, critical: active.filter((e) => effectiveSeverity(e) === 'CRITICAL').length, pending: active.filter((e) => !e.assignedTeamId).length,
    activeOps: active.filter((e) => e.assignedTeamId).length, avail: teams.filter((t) => t.availability === 'AVAILABLE').length, busy: teams.filter((t) => t.availability === 'BUSY').length,
    done: ems.filter((e) => e.status === 'RESOLVED').length, nodes: snapshot?.peers ?? 0, pendingMsgs: snapshot?.pending ?? 0,
  }
  const top = [...active].sort((a, b) => SEVERITY_RANK[effectiveSeverity(b)] - SEVERITY_RANK[effectiveSeverity(a)] || b.createdAt.localeCompare(a.createdAt)).slice(0, 6)
  return (
    <div className="space-y-4">
      <OverdueTeams />
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 xl:grid-cols-9">
        <Stat label="Total SOS" value={m.total} /><Stat label="Critical" value={m.critical} tone="text-sev-critical" /><Stat label="Pending" value={m.pending} tone="text-sev-high" /><Stat label="Active ops" value={m.activeOps} />
        <Stat label="Teams free" value={m.avail} tone="text-ok" /><Stat label="Teams busy" value={m.busy} /><Stat label="Completed" value={m.done} /><Stat label="Comm nodes" value={m.nodes} tone="text-violet" /><Stat label="Pending msgs" value={m.pendingMsgs} />
      </div>
      <div className="grid gap-4 xl:grid-cols-[1fr_380px]">
        <MapView className="h-[55vh] xl:h-[calc(100vh-15rem)]" markers={markers} />
        <div className="space-y-4 xl:max-h-[calc(100vh-15rem)] xl:overflow-y-auto">
          {sel ? <IncidentPanel id={sel} onClose={() => setSel(null)} /> : <Card><CardTitle right={<Link to="/command/incidents" className="text-xs text-accent">All</Link>}>Top priority</CardTitle>
            {top.length ? <ul className="space-y-2">{top.map((e) => <li key={e.id}><button onClick={() => setSel(e.id)} className="flex w-full items-center justify-between gap-2 rounded-lg p-2 text-left text-sm hover:bg-white/5"><span>{CATEGORY_LABEL[e.category]}<span className="block text-xs text-muted">{e.name} · {timeAgo(e.createdAt)}</span>{!e.verified && <span className="block text-xs font-medium text-yellow-300">Unverified</span>}</span><span className="flex flex-col items-end gap-1"><SeverityBadge severity={effectiveSeverity(e)} /><StatusBadge status={e.status} /></span></button></li>)}</ul>
              : <Empty>No active emergencies. Real SOS alerts appear here when received.</Empty>}</Card>}
        </div>
      </div>
    </div>)
}
