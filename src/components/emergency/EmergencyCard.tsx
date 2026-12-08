import { MapPin, Users, Clock, Battery } from 'lucide-react'
import { Card, SeverityBadge, StatusBadge } from '@/components/ui'
import { CATEGORY_LABEL, effectiveSeverity, type Emergency } from '@/types'
import { fmtTime } from '@/utils/format'
import { useT } from '@/i18n'
import { useLocation } from 'react-router-dom'
export function EmergencyCard({ e, children, onClick }: { e: Emergency; children?: React.ReactNode; onClick?: () => void }) {
  const t = useT(), { pathname } = useLocation()
  const category = pathname.startsWith('/command') ? CATEGORY_LABEL[e.category] : t(CATEGORY_LABEL[e.category])
  return (
    <Card className={onClick ? 'cursor-pointer transition hover:border-accent/40' : ''} onClick={onClick}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div><div className="font-medium">{category}</div><div className="font-mono text-xs text-muted">{e.id}</div></div>
        <div className="flex flex-wrap gap-1.5"><SeverityBadge severity={effectiveSeverity(e)} overridden={!!e.severityOverride} /><StatusBadge status={e.status} />{!e.verified && <span className="rounded-full border border-sev-medium/40 bg-sev-medium/10 px-2 py-0.5 text-xs text-yellow-300">Unverified</span>}</div>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 text-sm text-muted sm:grid-cols-4">
        <div className="flex items-center gap-1.5"><Users size={14} />{e.name} · {e.peopleAffected}</div>
        <div className="flex items-center gap-1.5"><MapPin size={14} />{e.lat.toFixed(4)}, {e.lng.toFixed(4)}</div>
        <div className="flex items-center gap-1.5"><Clock size={14} />{fmtTime(e.createdAt)}</div>
        {e.battery !== undefined && <div className="flex items-center gap-1.5"><Battery size={14} />{e.battery}%</div>}
      </dl>
      {e.description && <p className="mt-2 text-sm">{e.description}</p>}
      {children}
    </Card>)
}
