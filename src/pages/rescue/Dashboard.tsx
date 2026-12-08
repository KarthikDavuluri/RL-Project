import { Link } from 'react-router-dom'
import { MapPin } from 'lucide-react'
import { Card, CardTitle, Empty, Stat, AvailBadge, Select, AssignmentBadge, SeverityBadge } from '@/components/ui'
import { MiniMap } from '@/components/maps/MiniMap'
import type { MapMarker } from '@/components/maps/MapView'
import { useMemo } from 'react'
import { useMyTeam, useAllEmergencies, nearest } from '@/hooks/useData'
import { useMyAssignments, useTeamPosition } from './shared'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { useApp } from '@/app/AppProvider'
import { setAvailability } from '@/services/assignment'
import { CATEGORY_LABEL, effectiveSeverity, type Availability } from '@/types'
import { formatDistance } from '@/utils/geo'
import { timeAgo } from '@/utils/format'
import { useT } from '@/i18n'
import { CheckInCard } from '@/components/rescue/CheckIn'
import { ProvisionWarning } from '@/components/communication/ProvisionWarning'

export default function Dashboard() {
  const { comm } = useApp(); const team = useMyTeam(); const gps = useTeamPosition()
  const t = useT()
  const asg = useMyAssignments(), all = useAllEmergencies()
  const members = useLive(() => (team ? getDb().teamMembers.where('teamId').equals(team.id).toArray() : []), [team?.id])
  const updates = useLive(() => (team ? getDb().rescueUpdates.where('teamId').equals(team.id).reverse().sortBy('createdAt') : []), [team?.id])
  const open = asg?.filter((a) => !['COMPLETED', 'REJECTED'].includes(a.status)) ?? []
  const near = nearest(all?.filter((e) => e.status !== 'RESOLVED'), gps.fix, 4)
  const emMarkers = useMemo<MapMarker[]>(() => (all ?? []).filter((e) => e.status !== 'RESOLVED').map((e) => ({ id: e.id, lat: e.lat, lng: e.lng, kind: 'emergency' as const, severity: effectiveSeverity(e), label: CATEGORY_LABEL[e.category], popup: [CATEGORY_LABEL[e.category], e.name, effectiveSeverity(e)] })), [all])
  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-semibold">{team?.name ?? 'Rescue team'}</h1><p className="text-sm text-muted">Leader: {team?.leaderName} · {members?.length ?? 0} member(s)</p></div>
        {team && <div className="flex items-center gap-2"><AvailBadge a={team.availability} /><Select className="w-40" value={team.availability} onChange={(e) => comm && setAvailability(team.id, e.target.value as Availability, comm)} aria-label="Availability">{['AVAILABLE', 'BUSY', 'RETURNING', 'UNAVAILABLE'].map((a) => <option key={a} value={a}>{a[0] + a.slice(1).toLowerCase()}</option>)}</Select></div>}</div>
      <ProvisionWarning />
      {team && <CheckInCard team={team} />}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><Stat label={t('New requests')} value={asg?.filter((a) => a.status === 'RECEIVED').length ?? 0} tone="text-accent" /><Stat label={t('Active missions')} value={open.filter((a) => a.status !== 'RECEIVED').length} /><Stat label={t('Completed')} value={asg?.filter((a) => a.status === 'COMPLETED').length ?? 0} /><Stat label={t('People rescued')} value={updates?.reduce((n, u) => n + (u.rescued ?? 0), 0) ?? 0} /></div>
      <Card className="overflow-hidden"><CardTitle right={<Link to="/rescue/map" className="text-xs text-accent">{t('Full map')}</Link>}>{t('Map')}</CardTitle><MiniMap pos={gps.fix} extra={emMarkers} className="h-72" /></Card>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card><CardTitle right={<Link to="/rescue/assignments" className="text-xs text-accent">{t('Open')}</Link>}>{t('Assigned emergencies')}</CardTitle>
          {open.length ? <ul className="space-y-2">{open.map((a) => <li key={a.id} className="flex items-center justify-between gap-2 text-sm"><span>{a.emergency ? CATEGORY_LABEL[a.emergency.category] : a.emergencyId}<span className="block text-xs text-muted">{a.emergency?.name}</span></span><AssignmentBadge status={a.status} /></li>)}</ul> : <Empty>{t('No active assignments.')}</Empty>}</Card>
        <Card><CardTitle>{t('Nearby emergencies')}</CardTitle>
          {near.length ? <ul className="space-y-2 text-sm">{near.map(({ item, d }) => <li key={item.id} className="flex items-center justify-between gap-2"><span>{CATEGORY_LABEL[item.category]} · {item.name}</span><span className="flex items-center gap-2"><SeverityBadge severity={effectiveSeverity(item)} />{formatDistance(d)}</span></li>)}</ul> : <Empty>{gps.fix ? 'No known emergencies near you.' : 'Waiting for GPS.'}</Empty>}</Card>
        <Card><CardTitle>{t('Current location')}</CardTitle><div className="flex items-center gap-2 text-sm"><MapPin size={16} className="text-accent" />{gps.fix ? <span className="font-mono">{gps.fix.lat.toFixed(5)}, {gps.fix.lng.toFixed(5)} <span className="text-muted">±{Math.round(gps.fix.accuracy)} m</span></span> : <span className="text-muted">GPS {gps.status.toLowerCase()}</span>}</div></Card>
        <Card><CardTitle>{t('Rescue activity')}</CardTitle>{updates?.length ? <ul className="space-y-1.5 text-sm">{updates.slice(0, 5).map((u) => <li key={u.id} className="flex justify-between"><span>{u.stage.replace(/_/g, ' ').toLowerCase()}{u.note ? ` — ${u.note}` : ''}</span><span className="text-xs text-muted">{timeAgo(u.createdAt)}</span></li>)}</ul> : <Empty>{t('No updates yet.')}</Empty>}</Card>
      </div>
    </div>)
}
