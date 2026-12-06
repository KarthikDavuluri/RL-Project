import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { Card, CardTitle, Empty } from '@/components/ui'
import { useAllEmergencies } from '@/hooks/useData'
import { packageCovers } from '@/services/maps/coverage'

/** Which regions exist offline on this device, and whether open incidents fall inside them. */
export function CoverageList() {
  const pkgs = (useLive(() => getDb().mapPackages.toArray(), []) ?? []).filter((p) => p.kind === 'TILES')
  const open = (useAllEmergencies() ?? []).filter((e) => e.status !== 'RESOLVED')
  const uncovered = open.filter((e) => !pkgs.some((p) => packageCovers(p, e.lat, e.lng)))
  return (
    <Card><CardTitle>Offline map regions</CardTitle>
      {pkgs.length ? <ul className="space-y-1.5 text-sm">{pkgs.map((p) => <li key={p.id}><span className="font-medium">{p.name}</span><span className="block text-xs text-muted">z{p.minZoom}–{p.maxZoom} · {p.tileCount} tiles · {p.bounds && `${p.bounds[0].toFixed(2)}…${p.bounds[2].toFixed(2)}°N, ${p.bounds[1].toFixed(2)}…${p.bounds[3].toFixed(2)}°E`}</span></li>)}</ul> : <Empty>No tile packages installed.</Empty>}
      {open.length > 0 && <p className={`mt-3 text-xs ${uncovered.length ? 'text-yellow-300' : 'text-green-300'}`}>{uncovered.length ? `${uncovered.length} of ${open.length} open incident(s) lie outside every offline tile region.` : `All ${open.length} open incident(s) are inside offline coverage.`}</p>}
    </Card>)
}
