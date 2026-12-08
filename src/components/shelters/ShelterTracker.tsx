/** Headcount, beds and supplies per shelter, for rescue teams and the command center. */
import { useState } from 'react'
import { Badge, Button, Card, Empty, Field, Input, Modal, Notice, Select } from '@/components/ui'
import { useApp } from '@/app/AppProvider'
import { useShelters } from '@/hooks/useData'
import { bedsFree, reportShelterStatus } from '@/services/shelters'
import { timeAgo } from '@/utils/format'
import type { Shelter, SupplyLevel } from '@/types'

const LEVEL: Record<SupplyLevel, string> = { OK: 'bg-ok/15 text-green-300', LOW: 'bg-sev-medium/15 text-yellow-300', OUT: 'bg-sev-critical/15 text-red-300' }
export function SupplyBadges({ s }: { s: Shelter }) {
  if (!s.status) return <span className="text-xs text-muted">No report yet</span>
  const free = bedsFree(s)
  return (
    <span className="flex flex-wrap items-center gap-1.5 text-xs">
      <Badge>{s.status.occupancy} people{free !== null ? ` · ${free} beds free` : ''}</Badge>
      <Badge className={LEVEL[s.status.water]}>Water {s.status.water}</Badge>
      <Badge className={LEVEL[s.status.medical]}>Medical {s.status.medical}</Badge>
      <span className="text-muted">{timeAgo(s.status.updatedAt)}</span>
    </span>)
}

export default function ShelterTracker() {
  const { comm } = useApp(); const shelters = useShelters()
  const [edit, setEdit] = useState<Shelter | null>(null)
  const [f, setF] = useState({ capacity: '0', occupancy: '0', water: 'OK' as SupplyLevel, medical: 'OK' as SupplyLevel, note: '' }), [err, setErr] = useState('')
  const open = (s: Shelter) => { setErr(''); setEdit(s); setF({ capacity: String(s.capacity ?? 0), occupancy: String(s.status?.occupancy ?? 0), water: s.status?.water ?? 'OK', medical: s.status?.medical ?? 'OK', note: s.status?.note ?? '' }) }
  async function save() {
    if (!edit || !comm) return
    try { await reportShelterStatus(edit.id, { capacity: Number(f.capacity), occupancy: Number(f.occupancy), water: f.water, medical: f.medical, note: f.note }, comm); setEdit(null) }
    catch (e) { setErr((e as { issues?: unknown[] }).issues ? 'Enter whole numbers of 0 or more.' : (e as Error).message) }
  }
  const level = (k: 'water' | 'medical', label: string) => <Field label={label}><Select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value as SupplyLevel })} aria-label={label}><option value="OK">OK</option><option value="LOW">Low</option><option value="OUT">Out</option></Select></Field>
  return (
    <div className="mx-auto max-w-4xl space-y-3"><h1 className="text-2xl font-semibold">Shelter status</h1>
      <p className="text-sm text-muted">Reports are saved on this device and shared with every device on the mesh. The newest report wins.</p>
      {!shelters?.length && <Empty>No shelters on this device. Import them in Settings → Offline maps.</Empty>}
      {[...(shelters ?? [])].sort((a, b) => a.name.localeCompare(b.name)).map((s) => (
        <Card key={s.id} className="flex flex-wrap items-center justify-between gap-2"><div className="min-w-0"><div className="font-medium">{s.name}</div><div className="mt-1"><SupplyBadges s={s} /></div>{s.status?.note && <div className="mt-1 text-xs text-muted">{s.status.note}</div>}</div>
          <Button size="sm" variant="secondary" onClick={() => open(s)}>Update</Button></Card>))}
      <Modal open={!!edit} onClose={() => setEdit(null)} title={edit?.name ?? 'Shelter'}>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3"><Field label="Beds in total"><Input type="number" min={0} value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field><Field label="People there now"><Input type="number" min={0} value={f.occupancy} onChange={(e) => setF({ ...f, occupancy: e.target.value })} /></Field></div>
          <div className="grid grid-cols-2 gap-3">{level('water', 'Water supply')}{level('medical', 'Medical supply')}</div>
          <Field label="Note (optional)"><Input value={f.note} maxLength={200} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
          {err && <Notice tone="danger">{err}</Notice>}
          <Button className="w-full" onClick={() => void save()}>Save and share</Button>
        </div>
      </Modal>
    </div>)
}
