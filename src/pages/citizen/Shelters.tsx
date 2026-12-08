import { Building2, Hospital as H } from 'lucide-react'
import { useGeolocation, lastKnownFix } from '@/hooks/useGeolocation'
import { useHospitals, useShelters } from '@/hooks/useData'
import { Card, Empty, CardTitle } from '@/components/ui'
import { bearing, compass, formatDistance, haversine } from '@/utils/geo'
import { Link } from 'react-router-dom'
import { SupplyBadges } from '@/components/shelters/ShelterTracker'
import { useT } from '@/i18n'
import type { Shelter } from '@/types'

export default function Shelters() {
  const gps = useGeolocation(); const pos = gps.fix ?? lastKnownFix()
  const shelters = useShelters(), hospitals = useHospitals()
  const t = useT()
  const rows = (list: { id: string; name: string; lat: number; lng: number; capacity?: number; beds?: number; notes?: string; status?: Shelter['status'] }[] | undefined) =>
    (list ?? []).map((s) => ({ ...s, d: pos ? haversine(pos, s) : null, b: pos ? compass(bearing(pos, s)) : '' })).sort((a, b) => (a.d ?? 0) - (b.d ?? 0))
  const item = (s: ReturnType<typeof rows>[number], icon: React.ReactNode) => (
    <Card key={s.id} className="flex items-center justify-between gap-3"><div className="flex items-center gap-3">{icon}<div><div className="font-medium">{s.name}</div><div className="text-xs text-muted">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}{s.capacity ? ` · capacity ${s.capacity}` : ''}{s.beds ? ` · ${s.beds} beds` : ''}</div>{s.status && <div className="mt-1"><SupplyBadges s={s as Shelter} /></div>}</div></div>
      <div className="text-right text-sm">{s.d !== null ? <><div className="font-medium">{formatDistance(s.d)}</div><div className="text-xs text-muted">{s.b}</div></> : <span className="text-muted">no fix</span>}</div></Card>)
  return (
    <div className="mx-auto max-w-3xl space-y-4"><h1 className="text-2xl font-semibold">{t('Shelters & hospitals')}</h1>
      <p className="text-sm text-muted">{t('From map data stored on this device. Distance is straight-line from your last known location.')}</p>
      {!shelters?.length && !hospitals?.length && <Empty>No shelter or hospital data imported. Open <Link className="text-accent underline" to="/settings">Settings → Offline maps</Link> to import a GeoJSON/map package.</Empty>}
      {!!shelters?.length && <><CardTitle>{t('Shelters')}</CardTitle>{rows(shelters).map((s) => item(s, <Building2 className="text-cyan" />))}</>}
      {!!hospitals?.length && <><CardTitle>{t('Hospitals')}</CardTitle>{(hospitals.length > 25 ? rows(hospitals).slice(0, 25) : rows(hospitals)).map((s) => item(s, <H className="text-fg" />))}</>}
    </div>)
}
