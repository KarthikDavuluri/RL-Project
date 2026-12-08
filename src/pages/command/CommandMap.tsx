import { useState } from 'react'
import { MapView } from '@/components/maps/MapView'
import { IncidentPanel } from '@/components/emergency/IncidentPanel'
import { useCommandMarkers } from './Dashboard'
import { Card } from '@/components/ui'
import { CoverageList } from '@/components/maps/CoverageList'
import { HazardPanel } from '@/components/maps/HazardPanel'

const LEGEND: [string, string][] = [['Critical', '#ef4444'], ['High', '#f97316'], ['Medium', '#eab308'], ['Low', '#3b82f6'], ['Rescue team', '#22c55e'], ['Shelter', '#22d3ee'], ['Comm node', '#8b5cf6'], ['Command', '#ff5a2c']]
export default function CommandMap() {
  const [sel, setSel] = useState<string | null>(null)
  const markers = useCommandMarkers(setSel)
  const [draft, setDraft] = useState<[number, number][] | null>(null) // corners of a danger area being drawn
  return (
    <div className="grid gap-4 xl:h-full xl:grid-cols-[1fr_400px]">
      <div className="flex flex-col gap-2"><div className="flex flex-wrap gap-3 text-xs text-muted">{LEGEND.map(([l, c]) => <span key={l} className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-full" style={{ background: c }} />{l}</span>)}<span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 border border-red-500 bg-red-500/20" />Affected zone</span></div>
        <MapView className="h-[65vh] xl:h-auto xl:flex-1" markers={markers} draft={draft ?? undefined} onMapClick={draft ? (lat, lng) => setDraft((d) => (d ? [...d, [lat, lng]] : d)) : undefined} /></div>
      <div className="space-y-4 xl:overflow-y-auto"><HazardPanel draft={draft} setDraft={setDraft} /><CoverageList />{sel ? <IncidentPanel id={sel} onClose={() => setSel(null)} /> : <Card className="text-sm text-muted">Click an emergency marker for details and actions.</Card>}</div>
    </div>)
}
