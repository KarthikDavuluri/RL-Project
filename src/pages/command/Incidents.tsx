import { useMemo, useState } from 'react'
import { Search } from 'lucide-react'
import { useAllEmergencies, useTeams } from '@/hooks/useData'
import { Empty, Input, Select, SeverityBadge, StatusBadge } from '@/components/ui'
import { IncidentPanel } from '@/components/emergency/IncidentPanel'
import { SmsImport } from '@/components/emergency/SmsSos'
import { CATEGORY_LABEL, effectiveSeverity, SEVERITY_RANK, SEVERITIES, STATUS_ORDER, STATUS_LABEL } from '@/types'
import { timeAgo } from '@/utils/format'
import { cn } from '@/utils/cn'

export default function Incidents() {
  const all = useAllEmergencies(), teams = useTeams()
  const [q, setQ] = useState(''), [sev, setSev] = useState(''), [st, setSt] = useState(''), [sort, setSort] = useState<'severity' | 'time'>('severity'), [sel, setSel] = useState<string | null>(null)
  const rows = useMemo(() => (all ?? []).filter((e) => (!sev || effectiveSeverity(e) === sev) && (!st || e.status === st) && (!q || `${e.id} ${e.name} ${e.description} ${CATEGORY_LABEL[e.category]}`.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => sort === 'severity' ? SEVERITY_RANK[effectiveSeverity(b)] - SEVERITY_RANK[effectiveSeverity(a)] || b.createdAt.localeCompare(a.createdAt) : b.createdAt.localeCompare(a.createdAt)), [all, q, sev, st, sort])
  return (
    <div className="grid gap-4 xl:grid-cols-[1fr_420px]">
      <div className="space-y-3"><h1 className="text-2xl font-semibold">Incident management</h1>
        <div className="flex flex-wrap gap-2"><div className="relative min-w-48 flex-1"><Search size={16} className="absolute top-3 left-3 text-muted" /><Input className="pl-9" placeholder="Search id, name, type…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search incidents" /></div>
          <Select className="w-36" value={sev} onChange={(e) => setSev(e.target.value)} aria-label="Filter severity"><option value="">All severities</option>{SEVERITIES.map((s) => <option key={s}>{s}</option>)}</Select>
          <Select className="w-48" value={st} onChange={(e) => setSt(e.target.value)} aria-label="Filter status"><option value="">All statuses</option>{STATUS_ORDER.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}</Select>
          <Select className="w-40" value={sort} onChange={(e) => setSort(e.target.value as 'severity' | 'time')} aria-label="Sort"><option value="severity">Sort: severity</option><option value="time">Sort: newest</option></Select></div>
        {!rows.length && <Empty>No incidents match. Real SOS alerts will appear here as they are received.</Empty>}
        <div className="overflow-hidden rounded-2xl border border-line"><table className="w-full text-sm"><thead className="bg-surface text-left text-xs text-muted uppercase"><tr><th className="p-3">Incident</th><th className="hidden p-3 md:table-cell">Team</th><th className="p-3">Severity</th><th className="p-3">Status</th></tr></thead>
          <tbody>{rows.map((e) => <tr key={e.id} onClick={() => setSel(e.id)} className={cn('cursor-pointer border-t border-line hover:bg-white/5', sel === e.id && 'bg-accent/10')}>
            <td className="p-3"><div className="font-medium">{CATEGORY_LABEL[e.category]} · {e.name}</div><div className="font-mono text-xs text-muted">{e.id} · {timeAgo(e.createdAt)}</div></td>
            <td className="hidden p-3 md:table-cell">{teams?.find((t) => t.id === e.assignedTeamId)?.name ?? <span className="text-muted">—</span>}</td>
            <td className="p-3"><SeverityBadge severity={effectiveSeverity(e)} overridden={!!e.severityOverride} /></td><td className="p-3"><StatusBadge status={e.status} /></td></tr>)}</tbody></table></div></div>
      <div className="space-y-4">{sel ? <IncidentPanel id={sel} onClose={() => setSel(null)} /> : <Empty>Select an incident to see details, timeline and actions.</Empty>}<SmsImport /></div>
    </div>)
}
