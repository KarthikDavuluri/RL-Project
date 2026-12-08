import { useEffect, useMemo, useState } from 'react'
import { MapPin, Minus, Plus, ChevronDown, Check, Radar } from 'lucide-react'
import { motion } from 'framer-motion'
import { Button, Field, Input, Notice, Textarea, Modal } from '@/components/ui'
import { CATEGORY_LABEL, type EmergencyCategory, type InjuryLevel, type Severity } from '@/types'
import { createSOS } from '@/services/emergency'
import { prioritize } from '@/services/prioritization'
import { emergencyId } from '@/utils/id'
import { readBattery } from '@/services/location'
import { useGeolocation, lastKnownFix } from '@/hooks/useGeolocation'
import { useApp } from '@/app/AppProvider'
import { MapView } from '@/components/maps/MapView'
import { cn } from '@/utils/cn'
import type { Emergency } from '@/types'
import { VoiceRecorder, type Take } from './VoiceClip'
import { attachClip } from '@/services/audio'
import { ProvisionWarning } from '@/components/communication/ProvisionWarning'
import { useT } from '@/i18n'

const SHORT: Record<EmergencyCategory, string> = { MEDICAL: 'Medical', FIRE: 'Fire', FLOOD: 'Flood', EARTHQUAKE: 'Earthquake', BUILDING_COLLAPSE: 'Collapse', TRAPPED_PERSON: 'Trapped', FOOD_WATER: 'Food / water', OTHER: 'Other' }
const HURT: { v: InjuryLevel; label: string; sev: Severity }[] = [{ v: 'NONE', label: 'Nobody hurt', sev: 'HIGH' }, { v: 'SERIOUS', label: 'Someone is hurt', sev: 'HIGH' }, { v: 'LIFE_THREATENING', label: 'Life-threatening', sev: 'CRITICAL' }]
const chip = (on: boolean) => cn('rounded-xl border px-3 py-2.5 text-sm font-medium transition', on ? 'border-accent bg-accent/15 text-fg' : 'border-line bg-surface text-muted hover:border-accent/40 hover:text-fg')

/** Quick SOS: what happened, how many people, anyone hurt, where. Everything else is automatic or optional. */
export function SOSForm({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (e: Emergency) => void }) {
  const { user, comm, snapshot } = useApp()
  const [done, setDone] = useState<'sent' | 'searching' | null>(null)
  const linked = !!snapshot && Object.values(snapshot.transports).some((t) => t?.state === 'CONNECTED' && t.hardwareVerified)
  const gps = useGeolocation(open)
  // one id per alert: kept while a failed save is retried, replaced once the alert exists
  const [pendingId, setPendingId] = useState(() => emergencyId())
  const [category, setCategory] = useState<EmergencyCategory>('MEDICAL'), [people, setPeople] = useState(1), [injury, setInjury] = useState<InjuryLevel>('NONE')
  const [injuryInfo, setInjuryInfo] = useState(''), [description, setDescription] = useState('')
  const [manual, setManual] = useState({ lat: '', lng: '' }), [useManual, setUseManual] = useState(false), [pick, setPick] = useState(false)
  const t = useT()
  const [clip, setClip] = useState<Take | null>(null), [clipNote, setClipNote] = useState('')
  const [battery, setBattery] = useState<number>(), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  useEffect(() => { void readBattery().then(setBattery) }, [open])
  const sev = HURT.find((h) => h.v === injury)!.sev
  const pr = useMemo(() => prioritize({ category, peopleAffected: people, injuryLevel: injury, injuryInfo, selfSeverity: sev, description }), [category, people, injury, injuryInfo, sev, description])
  const fix = gps.fix ?? (gps.status !== 'AVAILABLE' ? lastKnownFix() : null)
  const mlat = parseFloat(manual.lat), mlng = parseFloat(manual.lng)
  const coords = useManual ? (Number.isFinite(mlat) && Number.isFinite(mlng) ? { lat: mlat, lng: mlng, accuracy: undefined, ts: Date.now(), src: 'MANUAL' as const } : null) : fix ? { lat: fix.lat, lng: fix.lng, accuracy: fix.accuracy, ts: fix.timestamp, src: 'GPS' as const } : null

  async function submit() {
    if (!coords || !user || !comm) { setErr(!coords ? 'We need your location. Wait for GPS or tap Manual.' : 'Communication node not ready'); return }
    setBusy(true); setErr('')
    try {
      const e = await createSOS({ id: pendingId, citizenId: user.linkedId!, name: user.displayName, category, peopleAffected: people, lat: coords.lat, lng: coords.lng, accuracy: coords.accuracy, locationSource: coords.src, locationCapturedAt: new Date(coords.ts).toISOString(), injuryLevel: injury, injuryInfo, selfSeverity: sev, description, battery, commPriority: injury === 'LIFE_THREATENING' ? 'URGENT' : 'HIGH' }, comm)
      setPendingId(emergencyId())
      // the SOS is already safe on this device: a recording problem must never look like a failed SOS
      setClipNote('')
      if (clip) await attachClip(e.id, clip.blob, clip.durationMs, comm).then(() => setClip(null)).catch((x) => setClipNote(`Your SOS was sent without the voice message: ${(x as Error).message}`))
      setDone(linked ? 'sent' : 'searching'); setTimeout(() => { setDone(null); onCreated(e) }, 2600)
    } catch (x) { setErr((x as { issues?: { message: string }[] }).issues?.[0]?.message ?? (x as Error).message) } finally { setBusy(false) }
  }
  return (
    <Modal open={open} onClose={done ? () => undefined : onClose} title={t(done ? (done === 'sent' ? 'SOS sent' : 'Searching for the nearest device') : 'Send an SOS')}>
      {done ? (
        <motion.div initial={{ opacity: 0, scale: 0.92 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 300, damping: 24 }} className="flex flex-col items-center gap-4 py-8 text-center" role="status">
          {done === 'sent'
            ? <span className="grid h-20 w-20 place-items-center rounded-full bg-ok/15 text-ok"><Check size={40} /></span>
            : <span className="relative grid h-20 w-20 place-items-center rounded-full bg-accent/15 text-accent"><span className="absolute inset-0 animate-ping rounded-full bg-accent/20" /><Radar size={38} className="relative" /></span>}
          <p className="text-xl font-semibold">{t(done === 'sent' ? 'Your SOS has been sent successfully' : 'Searching for the nearest device…')}</p>
          {clipNote && <Notice tone="warn">{clipNote}</Notice>}
          {done === 'searching' && <p className="max-w-xs text-sm text-muted">{t('Your SOS is saved. It will be relayed through the mesh as soon as a nearby device is in reach.')}</p>}
        </motion.div>
      ) : (
      <div className="space-y-5">
        <ProvisionWarning />
        <fieldset><legend className="mb-2 text-xs font-medium text-muted">{t('What is happening?')}</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{(Object.keys(CATEGORY_LABEL) as EmergencyCategory[]).map((k) => <button key={k} type="button" aria-pressed={category === k} onClick={() => setCategory(k)} className={chip(category === k)}>{t(SHORT[k])}</button>)}</div></fieldset>

        <div className="grid gap-4 sm:grid-cols-[auto_1fr] sm:items-start">
          <div><div className="mb-2 text-xs font-medium text-muted">{t('People who need help')}</div>
            <div className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
              <button type="button" aria-label="Fewer people" onClick={() => setPeople((n) => Math.max(1, n - 1))} className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-white/5 hover:text-fg"><Minus size={16} /></button>
              <output aria-label="People affected" className="w-10 text-center text-lg font-semibold tabular-nums">{people}</output>
              <button type="button" aria-label="More people" onClick={() => setPeople((n) => Math.min(10000, n + 1))} className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-white/5 hover:text-fg"><Plus size={16} /></button></div></div>
          <fieldset><legend className="mb-2 text-xs font-medium text-muted">{t('Is anyone hurt?')}</legend>
            <div className="grid grid-cols-3 gap-2">{HURT.map((h) => <button key={h.v} type="button" aria-pressed={injury === h.v} onClick={() => setInjury(h.v)} className={chip(injury === h.v)}>{t(h.label)}</button>)}</div></fieldset>
        </div>

        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-center justify-between gap-3"><div className="flex min-w-0 items-center gap-2 text-sm"><MapPin size={16} className={coords ? 'shrink-0 text-ok' : 'shrink-0 text-muted'} />
            <span className="truncate">{coords ? <>{t(useManual ? 'Location set manually' : 'Your location found')}<span className="ml-2 font-mono text-xs text-muted">{coords.lat.toFixed(4)}, {coords.lng.toFixed(4)}{coords.accuracy !== undefined ? ` ±${Math.round(coords.accuracy)} m` : ''}</span></> : <span className="text-muted">{t(gps.status === 'ACQUIRING' ? 'Finding your location…' : 'Location not available')}</span>}</span></div>
            <button type="button" onClick={() => { if (useManual) { setUseManual(false); gps.retry() } else setUseManual(true) }} className="shrink-0 text-xs font-medium text-accent underline underline-offset-2">{t(useManual ? 'Use GPS' : 'Manual')}</button></div>
          {!useManual && !coords && gps.status !== 'ACQUIRING' && <p className="mt-2 text-xs text-yellow-200">GPS {gps.status.toLowerCase()}{gps.error ? ` (${gps.error})` : ''}. Tap “Manual” to enter or pick your position.</p>}
          {useManual && <div className="mt-3 grid grid-cols-2 gap-2"><Field label="Latitude"><Input inputMode="decimal" value={manual.lat} onChange={(e) => setManual({ ...manual, lat: e.target.value })} /></Field><Field label="Longitude"><Input inputMode="decimal" value={manual.lng} onChange={(e) => setManual({ ...manual, lng: e.target.value })} /></Field>
            <Button size="sm" variant="secondary" className="col-span-2" onClick={() => setPick((p) => !p)}>{pick ? 'Hide map' : 'Pick on the map'}</Button>
            {pick && <div className="col-span-2"><MapView className="h-56" center={coords ? [coords.lat, coords.lng] : undefined} markers={coords ? [{ id: 'm', lat: coords.lat, lng: coords.lng, kind: 'target', label: 'Selected' }] : []} onMapClick={(la, ln) => setManual({ lat: la.toFixed(6), lng: ln.toFixed(6) })} /></div>}</div>}
        </div>

        <details className="group rounded-xl border border-line">
          <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-sm text-muted hover:text-fg">{t('Add details (optional)')}<ChevronDown size={16} className="transition group-open:rotate-180" /></summary>
          <div className="space-y-3 px-3 pb-3">
            <Field label={t('Injury information')}><Input value={injuryInfo} onChange={(e) => setInjuryInfo(e.target.value)} placeholder="e.g. leg fracture, bleeding" maxLength={500} /></Field>
            <Field label={t('Anything else rescuers should know')}><Textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={1000} placeholder="Landmarks, access, hazards…" /></Field></div>
        </details>

        <VoiceRecorder value={clip} onChange={setClip} />

        {err && <Notice tone="danger">{err}</Notice>}
        <div><Button size="lg" variant="danger" className="w-full" disabled={busy || !coords} onClick={submit}>{t(busy ? 'Saving…' : 'Send SOS')}</Button>
          <p className="mt-2 text-center text-xs text-muted">Saved on this device first, then sent when a node is in reach · assessed as <b className="text-fg">{pr.severity}</b> by rules, not AI.</p></div>
      </div>)}
    </Modal>)
}
