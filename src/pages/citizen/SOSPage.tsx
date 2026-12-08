import { useState } from 'react'
import { Siren } from 'lucide-react'
import { Card, CardTitle, Empty, Notice, Select } from '@/components/ui'
import { SOSForm } from '@/components/emergency/SOSForm'
import { Link } from 'react-router-dom'
import { useMyEmergencies } from '@/hooks/useData'
import { CATEGORY_LABEL, type EmergencyCategory } from '@/types'
import { CATEGORY_GUIDE, sectionById } from '@/survival-guide/content'
import { useT } from '@/i18n'
import { usePrefs } from '@/app/prefs'

export default function SOSPage() {
  const [open, setOpen] = useState(false)
  const [cat, setCat] = useState<EmergencyCategory>('MEDICAL')
  const mine = useMyEmergencies()
  const t = useT(); const { lang } = usePrefs()
  const active = mine?.filter((e) => e.status !== 'RESOLVED') ?? []
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">{t('Emergency SOS')}</h1>
      <button onClick={() => setOpen(true)} className="sos-pulse flex w-full max-w-sm items-center justify-center gap-3 rounded-2xl bg-sev-critical px-5 py-4 text-white shadow-lg active:scale-[.99]" aria-label="Create SOS"><Siren size={24} /><span className="text-2xl font-black tracking-widest">SOS</span><span className="text-sm font-medium opacity-90">{t('Tap to send')}</span></button>
      {active.map((e) => { const sent = !['CREATED', 'QUEUED'].includes(e.status)
        return <Notice key={e.id} tone={sent ? 'ok' : 'warn'}><span className="flex flex-wrap items-center justify-between gap-2"><span className="font-medium">{t(sent ? 'SOS sent' : 'SOS saved — sending as soon as a node is in reach')} · {t(CATEGORY_LABEL[e.category])}</span><Link to="/citizen/my-alerts" className="text-xs underline">{t('Details')}</Link></span></Notice> })}
      <Card><CardTitle>{t('What to do while you wait (offline guidance)')}</CardTitle>
        <Select value={cat} onChange={(e) => setCat(e.target.value as EmergencyCategory)} className="mb-3 max-w-xs">{Object.entries(CATEGORY_LABEL).map(([k, v]) => <option key={k} value={k}>{t(v)}</option>)}</Select>
        <div className="space-y-3">{CATEGORY_GUIDE[cat].map((id) => { const s = sectionById(id, lang)!; return <div key={id} className="rounded-xl border border-line p-3"><div className="font-medium">{s.title}</div><ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm text-muted">{s.during.slice(0, 5).map((d) => <li key={d}>{d}</li>)}</ul></div> })}</div></Card>
      {!mine?.length && <Empty>{t('No SOS created yet.')}</Empty>}
      <SOSForm open={open} onClose={() => setOpen(false)} onCreated={() => setOpen(false)} />
    </div>)
}
