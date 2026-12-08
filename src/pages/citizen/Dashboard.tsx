import { Link } from 'react-router-dom'
import { Siren, MapPin, Building2, Shield } from 'lucide-react'
import { useState } from 'react'
import { useApp } from '@/app/AppProvider'
import { Button, Card, CardTitle, Empty, Notice, StatusBadge } from '@/components/ui'
import { useGeolocation, lastKnownFix } from '@/hooks/useGeolocation'
import { useMyEmergencies, useShelters, useTeams, nearest } from '@/hooks/useData'
import { SOSForm } from '@/components/emergency/SOSForm'
import { formatDistance } from '@/utils/geo'
import { CATEGORY_LABEL } from '@/types'
import { timeAgo } from '@/utils/format'
import { guideFor } from '@/survival-guide/content'
import { useT } from '@/i18n'
import { usePrefs } from '@/app/prefs'
import { ProvisionWarning } from '@/components/communication/ProvisionWarning'
import { useNavigate } from 'react-router-dom'
import { MiniMap } from '@/components/maps/MiniMap'

export default function Dashboard() {
  const { user, snapshot } = useApp(); const nav = useNavigate()
  const gps = useGeolocation(); const [open, setOpen] = useState(false)
  const mine = useMyEmergencies(), shelters = useShelters(), teams = useTeams()
  const t = useT(); const guide = guideFor(usePrefs().lang)
  const pos = gps.fix ?? lastKnownFix()
  const near = nearest(shelters, pos, 3)
  const nearTeams = nearest(teams?.filter((t) => t.lat !== undefined).map((t) => ({ ...t, lat: t.lat!, lng: t.lng! })), pos, 3)
  const anyLink = snapshot && Object.values(snapshot.transports).some((t) => t?.state === 'CONNECTED' && t.hardwareVerified)
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <div><h1 className="text-2xl font-semibold">{t('Welcome')}, {user?.displayName}</h1><p className="text-sm text-muted">{t('Everything on this page works without internet.')}</p></div>
      <ProvisionWarning />
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="flex flex-col items-center justify-center gap-3 py-5 lg:row-span-1">
          <button onClick={() => setOpen(true)} aria-label="Emergency SOS" className="sos-pulse grid h-28 w-28 place-items-center rounded-full bg-sev-critical text-white shadow-xl transition active:scale-95">
            <span className="text-center"><Siren size={26} className="mx-auto" /><span className="block text-2xl leading-tight font-black tracking-wider">SOS</span></span></button>
          <p className="text-center text-xs text-muted">{t('Tap to send an emergency alert')}</p>
          {!anyLink && <Notice tone="warn">{t('No verified radio/Bluetooth link. An SOS will be stored locally and sent when a communication node is available.')}</Notice>}
        </Card>
        <Card><CardTitle>{t('Current GPS')}</CardTitle>
          <div className="flex items-start gap-2"><MapPin className="mt-0.5 text-accent" size={18} />
            <div className="text-sm">{pos ? <><div className="font-mono text-base">{pos.lat.toFixed(5)}, {pos.lng.toFixed(5)}</div><div className="text-muted">±{Math.round(pos.accuracy)} m · {timeAgo(pos.timestamp)}</div></> : <span className="text-muted">No fix yet</span>}
              <div className="mt-1 text-xs text-muted">Status: {gps.status}{gps.status !== 'AVAILABLE' && <button className="ml-2 text-accent underline" onClick={gps.retry}>retry</button>}</div></div></div></Card>
        <Card><CardTitle right={<Link to="/citizen/my-alerts" className="text-xs text-accent">{t('All')}</Link>}>{t('Recent SOS activity')}</CardTitle>
          {mine?.length ? <ul className="space-y-2">{mine.slice(0, 3).map((e) => <li key={e.id} className="flex items-center justify-between gap-2 text-sm"><span>{CATEGORY_LABEL[e.category]}<span className="block text-xs text-muted">{timeAgo(e.createdAt)}</span></span><StatusBadge status={e.status} /></li>)}</ul> : <Empty>{t('No SOS alerts yet.')}</Empty>}</Card>
        <Card><CardTitle right={<Link to="/citizen/shelters" className="text-xs text-accent">{t('All')}</Link>}>{t('Nearby shelters')}</CardTitle>
          {near.length ? <ul className="space-y-1.5 text-sm">{near.map(({ item, d }) => <li key={item.id} className="flex justify-between gap-2"><span className="flex items-center gap-1.5"><Building2 size={14} className="text-cyan" />{item.name}</span><span className="text-muted">{formatDistance(d)}</span></li>)}</ul>
            : <Empty>{t(shelters?.length ? 'Waiting for a location fix.' : 'No shelter data on this device. Import a map package in Settings.')}</Empty>}</Card>
        <Card><CardTitle>{t('Nearby rescue teams')}</CardTitle>
          {nearTeams.length ? <ul className="space-y-1.5 text-sm">{nearTeams.map(({ item, d }) => <li key={item.id} className="flex justify-between"><span>{item.name}</span><span className="text-muted">{formatDistance(d)}</span></li>)}</ul> : <Empty>{t('No team positions known locally.')}</Empty>}</Card>
      </div>
      <Card className="overflow-hidden"><CardTitle right={<Link to="/citizen/map" className="text-xs text-accent">{t('Full map')}</Link>}>{t('Map')}</CardTitle>
        <MiniMap pos={pos} shelters={shelters} /></Card>
      <Card><CardTitle right={<Link to="/citizen/survival-guide" className="text-xs text-accent">{t('Open guide')}</Link>}>{t('Offline survival instructions')}</CardTitle>
        <div className="grid gap-2 sm:grid-cols-3">{guide.slice(0, 3).map((g) => <button key={g.id} onClick={() => nav(`/citizen/survival-guide?s=${g.id}`)} className="lift rounded-2xl border border-line p-3 text-left hover:border-accent/40"><div className="flex items-center gap-2 font-medium"><Shield size={15} className="text-accent" />{g.title}</div><p className="mt-1 text-xs text-muted">{g.summary}</p></button>)}</div></Card>
      <SOSForm open={open} onClose={() => setOpen(false)} onCreated={() => { setOpen(false); nav('/citizen/my-alerts') }} />
    </div>)
}
