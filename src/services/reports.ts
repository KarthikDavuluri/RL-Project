import type { Assignment, Emergency, RescueUpdate } from '@/types'
import { effectiveSeverity } from '@/types'

export function buildSummary(e: Emergency[], a: Assignment[], u: RescueUpdate[]) {
  const bySeverity: Record<string, number> = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 }, byCategory: Record<string, number> = {}
  for (const x of e) { bySeverity[effectiveSeverity(x)]++; byCategory[x.category] = (byCategory[x.category] ?? 0) + 1 }
  const resolved = e.filter((x) => x.status === 'RESOLVED')
  const mins = resolved.filter((x) => x.resolvedAt).map((x) => (Date.parse(x.resolvedAt!) - Date.parse(x.createdAt)) / 60000)
  return {
    total: e.length, resolved: resolved.length, open: e.length - resolved.length, bySeverity, byCategory, assignments: a.length,
    rescued: u.reduce((n, x) => n + (x.rescued ?? 0), 0), injured: u.reduce((n, x) => n + (x.injured ?? 0), 0),
    avgResolveMin: mins.length ? Math.round(mins.reduce((p, c) => p + c, 0) / mins.length) : null,
  }
}
const q = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@])/, "'$1")}"` // CSV-injection safe
export function emergenciesToCsv(e: Emergency[]): string {
  const head = ['id', 'created', 'name', 'category', 'people', 'lat', 'lng', 'severity', 'overridden', 'status', 'assignedTeam', 'verified']
  return [head.join(','), ...e.map((x) => [x.id, x.createdAt, x.name, x.category, x.peopleAffected, x.lat, x.lng, effectiveSeverity(x), !!x.severityOverride, x.status, x.assignedTeamId ?? '', x.verified].map(q).join(','))].join('\n')
}
