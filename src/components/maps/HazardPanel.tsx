/** Command center: draw a danger area on the map and send it to every device; clear it when it is over. */
import { Button, Card, CardTitle, Empty, Field, Input, Notice, Select } from '@/components/ui'
import { useState } from 'react'
import { useApp } from '@/app/AppProvider'
import { useLive } from '@/hooks/useLive'
import { getDb } from '@/database/db'
import { clearHazard, publishHazard, HAZARD_LABEL, type HazardKind } from '@/services/hazards'
import { HAZARD_KINDS } from '@/communication/schema'
import { ProvisionWarning } from '@/components/communication/ProvisionWarning'
import { timeAgo } from '@/utils/format'

export function HazardPanel({ draft, setDraft }: { draft: [number, number][] | null; setDraft: (d: [number, number][] | null) => void }) {
  const { comm } = useApp()
  const zones = useLive(async () => (await getDb().disasterZones.toArray()).filter((z) => z.live && !z.removed), [])
  const [name, setName] = useState(''), [kind, setKind] = useState<HazardKind>('FLOOD'), [msg, setMsg] = useState<{ t: 'ok' | 'danger'; s: string } | null>(null)
  const send = async () => {
    if (!comm || !draft) return
    try { const h = await publishHazard({ name, kind, ring: draft }, comm); setDraft(null); setName(''); setMsg({ t: 'ok', s: `“${h.name}” sent to the mesh.` }) }
    catch (e) { setMsg({ t: 'danger', s: (e as Error).message }) }
  }
  return (
    <Card className="space-y-3"><CardTitle>Live hazard areas</CardTitle>
      <ProvisionWarning />
      {msg && <Notice tone={msg.t}>{msg.s}</Notice>}
      {!draft ? <Button size="sm" onClick={() => { setMsg(null); setDraft([]) }}>Draw danger area</Button> : (
        <div className="space-y-2">
          <Notice>Click the map to mark the corners ({draft.length} marked, at least 3).</Notice>
          <Field label="Type"><Select value={kind} onChange={(e) => setKind(e.target.value as HazardKind)} aria-label="Hazard type">{HAZARD_KINDS.map((k) => <option key={k} value={k}>{HAZARD_LABEL[k]}</option>)}</Select></Field>
          <Field label="Name (optional)"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="e.g. River road under water" /></Field>
          <div className="flex flex-wrap gap-2"><Button size="sm" disabled={draft.length < 3} onClick={() => void send()}>Broadcast</Button><Button size="sm" variant="ghost" disabled={!draft.length} onClick={() => setDraft(draft.slice(0, -1))}>Undo corner</Button><Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button></div>
        </div>)}
      {zones?.length ? <ul className="divide-y divide-line">{zones.map((z) => <li key={z.id} className="flex items-center justify-between gap-2 py-1.5 text-sm"><span>{z.name}<span className="block text-xs text-muted">{HAZARD_LABEL[z.kind as HazardKind] ?? z.kind} · {timeAgo(z.updatedAt)}</span></span>
        <Button size="sm" variant="ghost" onClick={() => comm && void clearHazard(z.id, comm).catch((e) => setMsg({ t: 'danger', s: (e as Error).message }))}>Clear</Button></li>)}</ul> : <Empty>No live hazard areas.</Empty>}
    </Card>)
}
